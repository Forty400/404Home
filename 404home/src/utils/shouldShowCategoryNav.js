// 首页已把分类入口收进右栏「按场景找工具」，只在工具发现子页保留顶部分类条
const TOOL_DISCOVERY = new Set(['category', 'search', 'tool-detail'])

/**
 * Whether the tool CategoryNav should render for this route.
 * @param {string} routeName
 * @param {{ navOpen?: boolean }} [opts]
 */
export function shouldShowCategoryNav(routeName, opts = {}) {
  if (opts.navOpen) return false
  return TOOL_DISCOVERY.has(routeName)
}
