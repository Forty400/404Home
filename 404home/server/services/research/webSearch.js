/**
 * web_search — Tavily adapter for the AI researcher.
 *
 * Enabled only when WEB_SEARCH_PROVIDER=tavily and TAVILY_API_KEY is set.
 * Never throws: missing config / upstream errors come back as { ok:false, code }.
 */
const DEFAULT_TIMEOUT_MS = 8000

function provider() {
  return String(process.env.WEB_SEARCH_PROVIDER || '').trim().toLowerCase()
}

function isWebSearchAvailable() {
  return provider() === 'tavily' && !!String(process.env.TAVILY_API_KEY || '').trim()
}

function fail(error, code) {
  return { ok: false, error, code }
}

/**
 * @param {string} query
 * @param {{ maxResults?: number, fetchImpl?: Function, timeoutMs?: number }} opts
 */
async function webSearch(query, opts = {}) {
  const q = String(query || '').trim()
  if (!q) return fail('query 不能为空', 'MISSING_QUERY')
  if (!isWebSearchAvailable()) {
    return fail('未配置搜索服务（WEB_SEARCH_PROVIDER=tavily + TAVILY_API_KEY）', 'WEB_SEARCH_NOT_CONFIGURED')
  }
  const maxResults = Math.min(5, Math.max(1, Number(opts.maxResults) || 5))
  const fetchImpl = opts.fetchImpl || global.fetch
  const timeoutMs = Number(opts.timeoutMs || process.env.WEB_SEARCH_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  const baseUrl = (process.env.TAVILY_BASE_URL || 'https://api.tavily.com').replace(/\/$/, '')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(`${baseUrl}/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: process.env.TAVILY_API_KEY,
        query: q,
        max_results: maxResults,
        search_depth: 'basic'
      }),
      signal: controller.signal
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return fail(data?.detail || data?.error || `搜索服务错误 (${res.status})`, 'WEB_SEARCH_FAILED')
    }
    const results = (Array.isArray(data.results) ? data.results : [])
      .map((r) => ({
        title: String(r.title || '').slice(0, 160),
        url: String(r.url || ''),
        snippet: String(r.content || r.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 200)
      }))
      .filter((r) => r.url)
      .slice(0, maxResults)
    return { ok: true, query: q, provider: 'tavily', count: results.length, results, untrusted: true }
  } catch (err) {
    if (err?.name === 'AbortError') return fail('搜索超时', 'WEB_SEARCH_TIMEOUT')
    return fail(`搜索失败: ${err.message || err}`, 'WEB_SEARCH_FAILED')
  } finally {
    clearTimeout(timer)
  }
}

module.exports = { webSearch, isWebSearchAvailable }
