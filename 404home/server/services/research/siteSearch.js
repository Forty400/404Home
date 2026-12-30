/**
 * search_site — site-internal search for the AI researcher.
 *
 * shortcut: 站内检索暂走 posts LIKE + tools smartSearch；content-search Op4 的
 * searchContent 落地后切到 searchContent（types 由 type 映射）。
 */
const { db, parseTool } = require('../../db')
const { smartSearch } = require('../smartSearch')

function fail(error, code) {
  return { ok: false, error, code }
}

function stripMd(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_\-\[\]()!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function escapeLike(token) {
  return token.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function searchPosts(query, limit) {
  const tokens = query
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 4)
  if (!tokens.length) return []
  const clauses = []
  const params = []
  for (const token of tokens) {
    const like = `%${escapeLike(token)}%`
    clauses.push(
      `(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')`
    )
    params.push(like, like, like)
  }
  const rows = db
    .prepare(
      `SELECT id, type, title, summary, content, topic, created_at
       FROM posts
       WHERE lifecycle = 'published' AND (${clauses.join(' OR ')})
       ORDER BY is_hot DESC, created_at DESC, id DESC
       LIMIT ?`
    )
    .all(...params, limit)
  return rows.map((row) => ({
    type: 'post',
    title: row.title,
    snippet: String(row.summary || stripMd(row.content)).slice(0, 160),
    heading: row.topic || '',
    tags: [],
    date: String(row.created_at || '').slice(0, 10),
    url: row.type === 'news' ? `/news/${row.id}` : `/tutorials/${row.id}`
  }))
}

async function searchTools(query, limit) {
  const res = await smartSearch({ q: query, rerank: false })
  return {
    degraded: !!res.meta?.degraded,
    items: (res.items || []).slice(0, limit).map((it) => {
      const tool = parseTool(it.tool || {})
      return {
        type: 'tool',
        title: tool.name || '',
        snippet: String(tool.summary || '').slice(0, 160),
        heading: '',
        tags: tool.tags || [],
        date: String(tool.created_at || '').slice(0, 10),
        url: tool.slug ? `/tool/${tool.slug}` : ''
      }
    })
  }
}

/**
 * @param {{ query: string, type?: 'all'|'post'|'tool', limit?: number }} args
 */
async function searchSite({ query, type = 'all', limit = 8 } = {}) {
  const q = String(query || '').trim()
  if (!q) return fail('query 不能为空', 'MISSING_QUERY')
  const cap = Math.min(8, Math.max(1, Number(limit) || 5))
  const kind = ['all', 'post', 'tool'].includes(type) ? type : 'all'
  let items = []
  let degraded = true
  if (kind !== 'tool') {
    items = items.concat(searchPosts(q, cap))
  }
  if (kind !== 'post' && items.length < cap) {
    const toolRes = await searchTools(q, cap - items.length)
    degraded = toolRes.degraded
    items = items.concat(toolRes.items)
  }
  items = items.slice(0, cap)
  return {
    ok: true,
    query: q,
    count: items.length,
    mode: 'like',
    degraded,
    items
  }
}

module.exports = { searchSite }
