/**
 * Sidebar category shortcuts: shorten "AI写作工具" → "写作" and put common scenes first.
 */
const PREFERRED_SLUGS = [
  'writing',
  'image',
  'video',
  'office',
  'chat',
  'coding',
  'search',
  'agent',
  'design',
  'audio'
]

/**
 * @param {string} name
 */
export function shortCategoryName(name) {
  const raw = String(name || '').trim()
  if (!raw) return ''
  const stripped = raw.replace(/^AI\s*/i, '').replace(/(工具|助手|网站|平台|引擎|指令)$/, '')
  return stripped || raw
}

/**
 * @param {Array<{ slug: string }>} categories
 * @param {string[]} [preferred]
 */
export function orderCategories(categories, preferred = PREFERRED_SLUGS) {
  const list = Array.isArray(categories) ? categories.filter(Boolean) : []
  const rank = new Map(preferred.map((slug, index) => [slug, index]))
  return [...list].sort((a, b) => {
    const ra = rank.has(a.slug) ? rank.get(a.slug) : Number.MAX_SAFE_INTEGER
    const rb = rank.has(b.slug) ? rank.get(b.slug) : Number.MAX_SAFE_INTEGER
    if (ra !== rb) return ra - rb
    return 0
  })
}
