const { db, parseTool } = require('../db')
const { isConfigured } = require('./embeddings')
const { rrfFuse, keywordRetrieve, keywordSearchTools, vectorRetrieve } = require('./toolRetrieve')
const { rerank } = require('./toolRerank')

const TOP_N = () => Math.max(1, Number(process.env.RERANK_TOP_N || 5))
const KEYWORD_FALLBACK_NOTICE = '智能检索暂不可用，已按关键词搜索'
const KEYWORD_FALLBACK_REASON = '关键词兜底：按名称/简介/标签命中'

function loadTools(ids) {
  if (!ids.length) return new Map()
  const placeholders = ids.map(() => '?').join(',')
  const rows = db
    .prepare(`SELECT * FROM tools WHERE id IN (${placeholders})`)
    .all(...ids)
    .map(parseTool)
  return new Map(rows.map((t) => [t.id, t]))
}

function toItem(rank, score, reason, tool) {
  return {
    rank,
    score,
    reason,
    tool: tool
      ? {
          id: tool.id,
          name: tool.name,
          slug: tool.slug,
          summary: tool.summary,
          url: tool.url,
          tags: tool.tags || []
        }
      : null
  }
}

function hitsToItems(hits, topN, reasonFor) {
  const tools = loadTools(hits.map((h) => h.tool_id))
  return hits
    .map((h) => ({ ...h, tool: tools.get(h.tool_id) }))
    .filter((c) => c.tool)
    .slice(0, topN)
    .map((c, i) => toItem(i + 1, c.score, reasonFor(c, i), c.tool))
}

/**
 * Degraded path: no embedding key / vector upstream down. Never throws for
 * visitor traffic — answers from the tools table with keyword matching.
 */
function keywordFallback(q, notice = KEYWORD_FALLBACK_NOTICE) {
  const hits = keywordSearchTools(q)
  const items = hitsToItems(hits, TOP_N(), () => KEYWORD_FALLBACK_REASON)
  return {
    items,
    meta: {
      degraded: true,
      mode: 'keyword',
      keywordHits: hits.length,
      vectorHits: 0,
      rrfCandidates: hits.length,
      notice
    }
  }
}

/**
 * @param {{ q: string, rerank?: boolean }} opts
 */
async function smartSearch(opts = {}) {
  const q = String(opts.q || '').trim()
  if (!q) {
    const err = new Error('查询不能为空')
    err.status = 400
    err.code = 'INVALID_QUERY'
    throw err
  }

  if (!isConfigured()) {
    return keywordFallback(q)
  }

  const chunkCount = db.prepare('SELECT COUNT(*) AS n FROM tool_chunks').get().n
  if (!chunkCount) {
    try {
      const { reindexAllTools } = require('./toolIndex')
      await reindexAllTools()
    } catch {
      return keywordFallback(q)
    }
  }

  let hits
  let keywordHits = 0
  let vectorHits = 0
  try {
    const kw = keywordRetrieve(q)
    const vec = await vectorRetrieve(q)
    keywordHits = kw.length
    vectorHits = vec.length
    hits = rrfFuse([kw, vec])
  } catch {
    return keywordFallback(q, '向量服务暂不可用，已按关键词搜索')
  }

  const meta = {
    degraded: false,
    mode: 'hybrid',
    keywordHits,
    vectorHits,
    rrfCandidates: hits.length,
    notice: ''
  }

  if (!hits.length) {
    return { items: [], meta }
  }

  const tools = loadTools(hits.map((h) => h.tool_id))
  const candidates = hits
    .map((h) => ({ ...h, tool: tools.get(h.tool_id) }))
    .filter((c) => c.tool)
  const topN = TOP_N()

  const wantRerank = opts.rerank !== false && process.env.SMART_SEARCH_RERANK !== '0'
  if (!wantRerank) {
    return {
      items: candidates.slice(0, topN).map((c, i) => toItem(i + 1, c.score, '精排关闭：RRF', c.tool)),
      meta: { ...meta, degraded: true }
    }
  }

  try {
    const ranked = await rerank(q, candidates)
    const byId = new Map(candidates.map((c) => [c.tool_id, c]))
    const items = ranked.items
      .map((r, i) => {
        const c = byId.get(r.tool_id)
        if (!c) return null
        return toItem(i + 1, c.score, r.reason, c.tool)
      })
      .filter(Boolean)
    return { items, meta: { ...meta, degraded: ranked.degraded } }
  } catch {
    return {
      items: candidates
        .slice(0, topN)
        .map((c, i) => toItem(i + 1, c.score, '精排降级：RRF', c.tool)),
      meta: { ...meta, degraded: true }
    }
  }
}

module.exports = { smartSearch, keywordFallback }
