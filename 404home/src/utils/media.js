/**
 * 图片地址兼容工具：工具大图标（tools.icon）与文章封面（posts.cover）
 * 支持 /api/uploads/... 本站上传、站内绝对路径、http(s) 以及 data:image。
 * 非法/空值返回 ''，由展示组件回退到程序化图标或封面。
 */

/**
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeImageUrl(value) {
  if (typeof value !== 'string') return ''
  const url = value.trim()
  if (!url) return ''
  if (/^data:image\//i.test(url)) return url
  if (/^https?:\/\//i.test(url)) return url
  if (url.startsWith('//')) return url
  if (url.startsWith('/')) return url
  return ''
}

/**
 * @param {{ icon?: string } | null | undefined} tool
 * @returns {string}
 */
export function toolIconUrl(tool) {
  return normalizeImageUrl(tool && tool.icon)
}

/**
 * @param {{ cover?: string } | null | undefined} post
 * @returns {string}
 */
export function postCoverUrl(post) {
  return normalizeImageUrl(post && post.cover)
}
