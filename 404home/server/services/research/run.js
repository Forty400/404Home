/**
 * AI researcher orchestration (spec 2.4 / 2.6 / 2.8).
 * One run = insert research_reports row → runAgentStream(scene research) → persist → charge.
 * Reuses the existing hand-written agent loop; no framework, no new loop.
 */
const { db } = require('../../db')
const llm = require('../llm')
const { buildAgentSystemPrompt } = require('../llm/prompt')
const { getSkill } = require('../../config/research-skills')
const { isWebSearchAvailable } = require('./webSearch')
const { extractSources } = require('./sources')
const { reportTitle } = require('./export')
const { chargeChat, getUser, publicUser } = require('../wallet')

const MAX_STEPS = 8
const DEGRADED_NOTICE = '未配置搜索服务，已改用站内检索'

const MODE_TOOLS = {
  site: ['search_site', 'search_tools', 'get_tool_detail', 'list_tools_by_tag'],
  web: ['search_site', 'web_search', 'fetch_page'],
  mixed: [
    'search_site',
    'search_tools',
    'get_tool_detail',
    'list_tools_by_tag',
    'web_search',
    'fetch_page'
  ]
}

function normalizeMode(raw) {
  return ['site', 'web', 'mixed'].includes(raw) ? raw : 'site'
}

function toolsForMode(mode) {
  return MODE_TOOLS[normalizeMode(mode)]
}

/** Requested mode → effective mode; web/mixed degrade to site when no search key. */
function resolveRunMode(mode) {
  const requested = normalizeMode(mode)
  if (requested !== 'site' && !isWebSearchAvailable()) {
    return { mode: 'site', degraded: true, notice: DEGRADED_NOTICE }
  }
  return { mode: requested, degraded: false, notice: '' }
}

function buildResearchMessages({ query, skill }) {
  const system = [
    buildAgentSystemPrompt(true, 'research'),
    `报告套路：${skill.name}。${skill.systemHint}`,
    `报告结构（按此顺序使用 ## 小标题）：${skill.outline.join(' / ')}`
  ].join('\n\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: String(query || '') }
  ]
}

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw
  try {
    const v = JSON.parse(raw || '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/** Shape a research_reports row for the API. */
function parseReportRow(row) {
  if (!row) return null
  return {
    ...row,
    sources: parseJsonArray(row.sources_json),
    tool_trace: parseJsonArray(row.tool_trace),
    truncated: false
  }
}

/**
 * @param {{ userId:number, query:string, skillId?:string, mode?:string, signal?:AbortSignal, emit?:Function }} opts
 */
async function runResearch({ userId, query, skillId, mode, signal, emit }) {
  const text = String(query || '').trim()
  const skill = getSkill(skillId)
  const resolved = resolveRunMode(mode)
  const runMode = resolved.mode
  const send = typeof emit === 'function' ? emit : () => {}

  const info = db
    .prepare(
      `INSERT INTO research_reports (user_id, title, query, skill, mode, status)
       VALUES (?, ?, ?, ?, ?, 'running')`
    )
    .run(userId, text.slice(0, 40), text, skill.id, runMode)
  const reportId = Number(info.lastInsertRowid)

  send({
    type: 'meta',
    runId: reportId,
    skill: skill.id,
    mode: runMode,
    degraded: resolved.degraded,
    notice: resolved.notice
  })

  const messages = buildResearchMessages({ query: text, skill })
  const toolContext = { counts: { web_search: 0, fetch_page: 0 } }
  let result = null
  let content = ''
  let trace = []
  let streamError = null

  try {
    for await (const ev of llm.chatStream({
      messages,
      signal,
      useTools: true,
      maxSteps: MAX_STEPS,
      toolNames: toolsForMode(runMode),
      toolContext
    })) {
      if (ev.type === 'delta') {
        content += ev.content || ''
        send({ type: 'delta', content: ev.content })
      } else if (ev.type === 'thinking') {
        send({ type: 'thinking', content: ev.content })
      } else if (ev.type === 'tool_call') {
        send({ type: 'tool_call', step: ev.step, calls: ev.calls })
      } else if (ev.type === 'tool_result') {
        trace = trace.concat((ev.results || []).map((r) => ({ ...r, step: ev.step })))
        send({ type: 'tool_result', step: ev.step, results: ev.results })
      } else if (ev.type === 'result') {
        result = ev
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      // stopped by timeout / user — keep partial content
    } else {
      streamError = err
    }
  }

  const aborted = !!signal?.aborted
  const finalTrace = result?.trace || trace
  const finalContent = result?.content || content || ''
  const sources = extractSources(finalTrace)
  const title = reportTitle(finalContent, text)
  const steps = result?.steps || 1
  let status = 'done'
  if (streamError) status = 'error'
  else if (aborted || !result) status = 'stopped'
  else if (!finalContent.trim()) status = 'error'

  const usage = result?.usage || { prompt_tokens: 0, completion_tokens: 0 }
  const cost = Number(result?.cost_cents || 0)
  const truncated = !!result?.truncated

  db.prepare(
    `UPDATE research_reports
     SET title = ?, status = ?, content_md = ?, sources_json = ?, tool_trace = ?,
         steps = ?, prompt_tokens = ?, completion_tokens = ?, cost_cents = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    title,
    status,
    finalContent,
    JSON.stringify(sources),
    JSON.stringify(finalTrace),
    steps,
    Number(usage.prompt_tokens || 0),
    Number(usage.completion_tokens || 0),
    cost,
    reportId
  )

  let charged = { charged_cents: 0, user: null }
  if (cost > 0 && status !== 'error') {
    try {
      charged = chargeChat(userId, cost, `research_${reportId}`)
    } catch (err) {
      // Balance raced to 0: still return the generated report (same as chat).
      if (err.code !== 'INSUFFICIENT_BALANCE') throw err
    }
  }

  return {
    report: {
      id: reportId,
      title,
      status,
      query: text,
      skill: skill.id,
      mode: runMode,
      content_md: finalContent,
      sources,
      tool_trace: finalTrace,
      steps,
      cost_cents: cost,
      truncated,
      prompt_tokens: Number(usage.prompt_tokens || 0),
      completion_tokens: Number(usage.completion_tokens || 0)
    },
    charged_cents: charged.charged_cents || 0,
    user: publicUser(charged.user || getUser(userId)),
    error: streamError
      ? { error: streamError.message || '上游调用失败', code: streamError.code || 'DEEPSEEK_UPSTREAM' }
      : null
  }
}

module.exports = {
  runResearch,
  buildResearchMessages,
  toolsForMode,
  resolveRunMode,
  parseReportRow,
  normalizeMode,
  MAX_STEPS,
  MODE_TOOLS,
  DEGRADED_NOTICE
}
