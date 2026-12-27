/**
 * Local function-calling tools exposed to the chat agent.
 * Read-only queries against the 404Home directory — no writes, no shell, no network.
 *
 * Single source of truth for the tool schema is shared/agent-tool-specs.json:
 * the site agent (OpenAI function calling) and mcp-server (MCP inputSchema)
 * both read the same file, so parameter names can never drift again.
 */
const fs = require('node:fs')
const path = require('node:path')
const { db, parseTool } = require('../../db')
const { smartSearch } = require('../smartSearch')

const SPECS_PATH = path.join(__dirname, '..', '..', '..', 'shared', 'agent-tool-specs.json')
const TOOL_SPECS = JSON.parse(fs.readFileSync(SPECS_PATH, 'utf8'))

/** OpenAI `tools` payload derived from the shared specs. */
const TOOL_DEFINITIONS = TOOL_SPECS.map((spec) => ({ type: 'function', function: spec }))
const TOOL_NAMES = TOOL_SPECS.map((spec) => spec.name)

/** Hard cap for a tool result sent back to the model (UTF-8 bytes). */
const MAX_RESULT_BYTES = Math.max(512, Number(process.env.AGENT_TOOL_MAX_BYTES) || 4096)
/** When truncated, keep at most this many characters of the JSON as preview. */
const PREVIEW_CHARS = 1200

/** Parse tool-call arguments (JSON string or object). Returns null when malformed. */
function parseArgs(raw) {
  if (raw == null || raw === '') return {}
  if (typeof raw === 'object') return raw
  try {
    const parsed = JSON.parse(String(raw))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function ok(payload) {
  return { ok: true, ...payload }
}

function fail(error, code) {
  return { ok: false, error, ...(code ? { code } : {}) }
}

/** Cut a string so its UTF-8 byte length stays within `maxBytes` (never splits a sequence). */
function utf8Slice(str, maxBytes) {
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str
  let lo = 0
  let hi = str.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (Buffer.byteLength(str.slice(0, mid), 'utf8') <= maxBytes) lo = mid
    else hi = mid - 1
  }
  return str.slice(0, lo)
}

/**
 * Serialize a tool result for the model, enforcing the 4KB cap.
 * Over the cap → `{ ok, truncated:true, preview:<first ~1200 chars> }`.
 */
function toToolContent(output) {
  const json = JSON.stringify(output == null ? fail('空结果') : output)
  if (Buffer.byteLength(json, 'utf8') <= MAX_RESULT_BYTES) return json
  let preview = json.slice(0, PREVIEW_CHARS)
  let wrapped = JSON.stringify({
    ok: output?.ok !== false,
    truncated: true,
    preview,
    originalBytes: Buffer.byteLength(json, 'utf8')
  })
  if (Buffer.byteLength(wrapped, 'utf8') <= MAX_RESULT_BYTES) return wrapped
  // Wrapper itself can exceed the cap when the budget is small: shrink the preview to fit.
  const overhead = Buffer.byteLength(wrapped, 'utf8') - Buffer.byteLength(preview, 'utf8')
  preview = utf8Slice(preview, Math.max(64, MAX_RESULT_BYTES - overhead))
  wrapped = JSON.stringify({
    ok: output?.ok !== false,
    truncated: true,
    preview,
    originalBytes: Buffer.byteLength(json, 'utf8')
  })
  return wrapped
}

/** search_tools — same retrieval chain as /api/smart-search and MCP search_tools. */
async function searchTools(args) {
  const query = String(args.query ?? '').trim()
  if (!query) return fail('query 不能为空', 'MISSING_QUERY')
  const limit = Math.min(8, Math.max(1, Number(args.limit) || 5))
  const res = await smartSearch({ q: query, rerank: true })
  const meta = res.meta || {}
  const tools = (res.items || []).slice(0, limit).map((it) => {
    const t = it.tool || {}
    return {
      id: t.id,
      slug: t.slug,
      name: t.name,
      summary: String(t.summary || '').slice(0, 120),
      tags: t.tags || [],
      url: t.url || '',
      reason: it.reason || ''
    }
  })
  return ok({
    query,
    count: tools.length,
    degraded: !!meta.degraded,
    mode: meta.mode || '',
    ...(meta.notice ? { notice: meta.notice } : {}),
    tools
  })
}

/** get_tool_detail — numeric id or slug (enabled tools only). */
function getToolDetail(args) {
  const raw = String(args.idOrSlug ?? '').trim()
  if (!raw) return fail('idOrSlug 不能为空', 'MISSING_ID_OR_SLUG')
  const numeric = /^\d+$/.test(raw)
  const row = db
    .prepare(
      `SELECT t.*, c.name AS category_name, c.slug AS category_slug
       FROM tools t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${numeric ? 't.id = ?' : 't.slug = ?'} AND t.enabled = 1`
    )
    .get(numeric ? Number(raw) : raw)
  if (!row) return fail(`未找到 ${numeric ? 'id' : 'slug'} 为 "${raw}" 的工具`, 'NOT_FOUND')
  const tool = parseTool(row)
  return ok({
    id: tool.id,
    name: tool.name,
    slug: tool.slug,
    summary: tool.summary,
    url: tool.url,
    category: tool.category_name || '',
    category_slug: tool.category_slug || '',
    tags: tool.tags,
    pricing: tool.pricing,
    scenario: tool.scenario,
    is_hot: tool.is_hot
  })
}

/** list_tools_by_tag — case-insensitive substring match on parsed tags, max 10. */
function listToolsByTag(args) {
  const tag = String(args.tag ?? '').trim()
  if (!tag) return fail('tag 不能为空', 'MISSING_TAG')
  const needle = tag.toLowerCase()
  const rows = db
    .prepare(
      `SELECT t.* FROM tools t
       WHERE t.enabled = 1 AND LOWER(IFNULL(t.tags, '')) LIKE ?
       ORDER BY t.is_hot DESC, t.sort ASC, t.id ASC`
    )
    .all(`%${needle}%`)
  const tools = rows
    .map(parseTool)
    .filter((t) => (t.tags || []).some((x) => String(x).toLowerCase().includes(needle)))
    .slice(0, 10)
    .map((t) => ({
      id: t.id,
      slug: t.slug,
      name: t.name,
      summary: String(t.summary || '').slice(0, 120),
      tags: t.tags
    }))
  return ok({ tag, count: tools.length, tools })
}

const HANDLERS = {
  search_tools: searchTools,
  get_tool_detail: getToolDetail,
  list_tools_by_tag: listToolsByTag
}

/**
 * Execute a tool call. Never throws: every failure comes back as
 * `{ ok:false, error }` so the model can read it and recover, and the loop stays alive.
 */
async function executeTool(name, rawArgs) {
  const args = parseArgs(rawArgs)
  if (args === null) return fail('工具参数不是合法 JSON', 'BAD_ARGS')
  const handler = HANDLERS[name]
  if (!handler) return fail(`未知工具: ${name}`, 'UNKNOWN_TOOL')
  try {
    return await handler(args)
  } catch (err) {
    return fail(`工具执行失败: ${err.message || err}`, 'TOOL_ERROR')
  }
}

module.exports = {
  TOOL_SPECS,
  TOOL_DEFINITIONS,
  TOOL_NAMES,
  parseArgs,
  executeTool,
  toToolContent,
  MAX_RESULT_BYTES
}
