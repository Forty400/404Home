/**
 * Deterministic source extraction from tool_trace (spec 2.7).
 * The model never authors URLs: sources only come from tool results,
 * deduped by url, order stable, capped at 20.
 */
const MAX_SOURCES = 20
const SNIPPET_MAX = 160

function snippetOf(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SNIPPET_MAX)
}

/**
 * @param {Array<{name:string, result?:object}>} trace
 * @returns {Array<{type:'web'|'site', title:string, url:string, snippet:string}>}
 */
function extractSources(trace) {
  const out = []
  const seen = new Set()
  const push = (src) => {
    if (!src || !src.url) return
    const url = String(src.url)
    if (seen.has(url)) return
    if (out.length >= MAX_SOURCES) return
    seen.add(url)
    out.push({
      type: src.type === 'site' ? 'site' : 'web',
      title: String(src.title || url).slice(0, 160),
      url,
      snippet: snippetOf(src.snippet)
    })
  }
  for (const item of Array.isArray(trace) ? trace : []) {
    if (!item || !item.result || item.result.ok === false) continue
    const result = item.result
    if (item.name === 'web_search' && Array.isArray(result.results)) {
      for (const r of result.results) {
        push({ type: 'web', title: r.title, url: r.url, snippet: r.snippet })
      }
    } else if (item.name === 'fetch_page' && result.url) {
      push({ type: 'web', title: result.title, url: result.url, snippet: result.text })
    } else if (item.name === 'search_site' && Array.isArray(result.items)) {
      for (const it of result.items) {
        push({ type: 'site', title: it.title, url: it.url, snippet: it.snippet })
      }
    }
  }
  return out
}

module.exports = { extractSources, MAX_SOURCES, SNIPPET_MAX }
