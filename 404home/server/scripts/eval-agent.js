#!/usr/bin/env node
/**
 * Agent tool-loop evaluation.
 *
 *   node scripts/eval-agent.js                 # real LLM (DEEPSEEK_API_KEY in .env), needs network/quota
 *   node scripts/eval-agent.js --stub          # scripted AGENT_STUB_PLAN + stub embeddings, offline, CI-safe
 *   node scripts/eval-agent.js --limit 5       # first N golden cases only (cost control)
 *
 * Outputs:
 *   real  → server/data/eval/agent-eval-latest.json
 *   stub  → server/data/eval/agent-eval-stub.json
 *
 * Notes:
 * - Stub mode uses a temp DB (seed + stub vectors), so it never touches server/data/404home.db.
 * - Real mode without EMBEDDING_API_KEY still runs, but retrieval degrades to keyword-only;
 *   the file records env.embedding=false / degradedCount so those numbers are NEVER quoted
 *   as hybrid-retrieval results.
 */
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')

require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

const argv = process.argv.slice(2)
const STUB = argv.includes('--stub')
const limitIdx = argv.indexOf('--limit')
const LIMIT = limitIdx >= 0 ? Math.max(1, Number(argv[limitIdx + 1]) || 0) : 0

if (STUB) {
  if (!process.env.DB_PATH) {
    process.env.DB_PATH = path.join(
      os.tmpdir(),
      `404home-eval-stub-${process.pid}-${Date.now()}.db`
    )
  }
  process.env.EMBEDDING_STUB = '1'
  process.env.EMBEDDING_API_KEY = ''
  process.env.SMART_SEARCH_RERANK = '0'
  delete process.env.DEEPSEEK_STUB
  if (!process.env.DEEPSEEK_API_KEY) process.env.DEEPSEEK_API_KEY = 'stub-plan-key'
  process.env.DEEPSEEK_MODEL = 'stub-plan-model'
}

const { db, parseTool } = require('../db')
const { seed } = require('../seed')
const llm = require('../services/llm')
const { maxStepsOf } = require('../services/llm/agent')
const { buildAgentSystemPrompt } = require('../services/llm/prompt')

const GOLDEN_PATH = path.join(__dirname, '..', 'data', 'eval', 'agent-golden.json')

function p95(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1))
  return Math.round(sorted[idx])
}

function round(n, d = 4) {
  if (!Number.isFinite(n)) return 0
  const p = 10 ** d
  return Math.round(n * p) / p
}

/** Does this case's retrieval result hit any expected slug in top-3 (or in the final text)? */
function caseHit(c, g, slugNames) {
  const trace = Array.isArray(c.trace) ? c.trace : []
  const lastSearch = [...trace].reverse().find((t) => t && t.name === 'search_tools')
  const top3 = (lastSearch?.result?.tools || []).slice(0, 3).map((t) => t && t.slug).filter(Boolean)
  if (g.mustIncludeSlugs.some((s) => top3.includes(s))) return true
  const text = String(c.content || '').toLowerCase()
  return g.mustIncludeSlugs.some((s) => {
    const name = slugNames.get(s) || ''
    return text.includes(String(s).toLowerCase()) || (name && text.includes(name.toLowerCase()))
  })
}

/**
 * Pure metric computation (exported for unit tests).
 * cases: [{ id, steps, trace, content, latency_ms, cost_cents, truncated, error }]
 * golden: agent-golden.json entries; opts: { maxSteps, slugNames: Map<slug, name> }
 */
function computeMetrics(cases, golden, opts = {}) {
  const maxSteps = Number(opts.maxSteps) || maxStepsOf()
  const slugNames = opts.slugNames instanceof Map ? opts.slugNames : new Map()
  const byId = new Map((golden || []).map((g) => [g.id, g]))
  const list = cases || []
  const total = list.length

  let selOk = 0
  let selTotal = 0
  let msOk = 0
  let msTotal = 0
  let hitOk = 0
  let hitTotal = 0
  let stepLimit = 0
  let errCount = 0
  let stepsSum = 0
  let costSum = 0
  const latencies = []

  for (const c of list) {
    const g = byId.get(c.id) || {}
    const trace = Array.isArray(c.trace) ? c.trace : []
    const called = trace.map((t) => t && t.name).filter(Boolean)
    const calledSet = new Set(called)

    if (Array.isArray(g.expectTools) && g.expectTools.length) {
      selTotal++
      if (g.expectTools.every((n) => calledSet.has(n))) selOk++
    } else if (g.mustNotCallTools) {
      selTotal++
      if (called.length === 0) selOk++
    }

    if (Number(g.minSteps) >= 2) {
      msTotal++
      const expect = g.expectTools || []
      if (Number(c.steps) >= Number(g.minSteps) && expect.every((n) => calledSet.has(n))) msOk++
    }

    if (Array.isArray(g.mustIncludeSlugs) && g.mustIncludeSlugs.length) {
      hitTotal++
      if (caseHit(c, g, slugNames)) hitOk++
    }

    const steps = Number(c.steps) || 0
    if (c.truncated || (maxSteps && steps >= maxSteps)) stepLimit++
    const failed = !!c.error || !String(c.content || '').trim()
    if (failed) errCount++
    stepsSum += steps
    costSum += Number(c.cost_cents) || 0
    latencies.push(Number(c.latency_ms) || 0)
  }

  return {
    tool_selection_acc: selTotal ? round(selOk / selTotal) : 0,
    multi_step_rate: msTotal ? round(msOk / msTotal) : 0,
    final_hit_at_3: hitTotal ? round(hitOk / hitTotal) : 0,
    avg_steps: total ? round(stepsSum / total, 2) : 0,
    p95_latency_ms: p95(latencies),
    avg_cost_cents: total ? round(costSum / total, 2) : 0,
    step_limit_rate: total ? round(stepLimit / total) : 0,
    error_rate: total ? round(errCount / total) : 0,
    counts: { total, toolSelection: selTotal, multiStep: msTotal, hit: hitTotal }
  }
}

/** Scripted upstream plan for --stub: follow each golden case's expected tool chain. */
function buildStubPlan(g) {
  if (g.mustNotCallTools || !Array.isArray(g.expectTools) || !g.expectTools.length) {
    return [{ content: `这个概念问题无需查工具库，直接回答：${g.query}` }]
  }
  const plan = []
  if (g.expectTools.includes('search_tools')) {
    plan.push({ tool_calls: [{ name: 'search_tools', arguments: { query: g.query, limit: 5 } }] })
    if (g.expectTools.includes('get_tool_detail')) {
      const ref = g.detailRef || (g.mustIncludeSlugs && g.mustIncludeSlugs[0]) || 'deepseek'
      plan.push({ tool_calls: [{ name: 'get_tool_detail', arguments: { idOrSlug: ref } }] })
    }
  } else if (g.expectTools.includes('list_tools_by_tag')) {
    plan.push({ tool_calls: [{ name: 'list_tools_by_tag', arguments: { tag: g.tag || '视频' } }] })
  }
  plan.push({ content: `已根据工具库结果整理回答：${g.query}` })
  return plan
}

async function runCase(g) {
  const startedAt = Date.now()
  try {
    if (STUB) process.env.AGENT_STUB_PLAN = JSON.stringify(buildStubPlan(g))
    const messages = [
      { role: 'system', content: buildAgentSystemPrompt(true) },
      { role: 'user', content: g.query }
    ]
    const res = await llm.chat({ provider: 'deepseek', messages, useTools: true })
    return {
      id: g.id,
      query: g.query,
      steps: res.steps,
      trace: res.trace || [],
      content: res.content || '',
      truncated: !!res.truncated,
      cost_cents: res.cost_cents || 0,
      latency_ms: Date.now() - startedAt,
      error: null
    }
  } catch (err) {
    return {
      id: g.id,
      query: g.query,
      steps: 0,
      trace: [],
      content: '',
      truncated: false,
      cost_cents: 0,
      latency_ms: Date.now() - startedAt,
      error: err.message || String(err)
    }
  }
}

function slimCase(c, g, slugNames) {
  return {
    id: c.id,
    query: c.query,
    steps: c.steps,
    toolCalls: (c.trace || []).map((t) => ({
      name: t.name,
      args: t.arguments || {},
      ms: t.ms != null ? t.ms : null
    })),
    latency_ms: c.latency_ms,
    cost_cents: c.cost_cents,
    hit:
      Array.isArray(g.mustIncludeSlugs) && g.mustIncludeSlugs.length
        ? caseHit(c, g, slugNames)
        : null,
    error: c.error || null
  }
}

async function main() {
  const goldenAll = JSON.parse(fs.readFileSync(GOLDEN_PATH, 'utf8'))
  const golden = LIMIT ? goldenAll.slice(0, LIMIT) : goldenAll
  if (!golden.length) throw new Error('golden set empty')

  if (!db.prepare('SELECT COUNT(*) AS n FROM tools').get().n) seed()
  const slugNames = new Map(
    db
      .prepare('SELECT slug, name FROM tools')
      .all()
      .map((r) => [r.slug, r.name])
  )

  if (!STUB) {
    const st = llm.getStatus()
    if (!st.configured) {
      console.error('DEEPSEEK_API_KEY 未配置，无法运行真实评测（可先用 --stub 验证链路）')
      process.exit(1)
    }
  }

  console.log(
    `eval:agent mode=${STUB ? 'stub' : 'real'} n=${golden.length} ` +
      `maxSteps=${maxStepsOf()} embedding=${STUB ? 'stub' : !!process.env.EMBEDDING_API_KEY}`
  )

  const cases = []
  for (const g of golden) {
    const c = await runCase(g)
    cases.push(c)
    const hit = Array.isArray(g.mustIncludeSlugs) && g.mustIncludeSlugs.length
    const hitMark = hit ? (caseHit(c, g, slugNames) ? 'hit' : 'miss') : '-'
    const calls = (c.trace || []).map((t) => t.name).join('>') || 'none'
    console.log(
      `${g.id.padEnd(3)} steps=${c.steps} calls=${calls} ${hitMark.padEnd(4)} ` +
        `${c.latency_ms}ms ${c.error ? 'ERR:' + c.error : ''}`
    )
  }

  const slugNamesForMetrics = slugNames
  const metrics = computeMetrics(cases, golden, { maxSteps: maxStepsOf(), slugNames: slugNamesForMetrics })
  const degradedCount = cases.filter((c) =>
    (c.trace || []).some((t) => t && t.name === 'search_tools' && t.result && t.result.degraded)
  ).length
  const output = {
    mode: STUB ? 'stub' : 'real',
    model: STUB ? 'stub-plan' : llm.getStatus().model,
    ts: new Date().toISOString(),
    maxSteps: maxStepsOf(),
    env: {
      embedding: STUB ? false : !!process.env.EMBEDDING_API_KEY,
      rerank: STUB ? false : process.env.SMART_SEARCH_RERANK !== '0' && !!process.env.EMBEDDING_API_KEY,
      degradedCount
    },
    n: cases.length,
    metrics,
    cases: cases.map((c) => slimCase(c, golden.find((g) => g.id === c.id) || {}, slugNames))
  }

  const outFile = path.join(
    __dirname,
    '..',
    'data',
    'eval',
    STUB ? 'agent-eval-stub.json' : 'agent-eval-latest.json'
  )
  fs.writeFileSync(outFile, JSON.stringify(output, null, 2) + '\n')
  console.log('\nmetrics:', JSON.stringify(metrics, null, 2))
  console.log('written:', outFile)
  if (STUB && process.env.DB_PATH && process.env.DB_PATH.includes('404home-eval-stub')) {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(process.env.DB_PATH + suffix)
      } catch {
        /* ignore */
      }
    }
  }
}

module.exports = { computeMetrics, buildStubPlan, caseHit, p95 }

if (require.main === module) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
