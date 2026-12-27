/**
 * Pick hero "常用工具" shortcuts: prefer hot tools, spread across categories first,
 * then fill the remaining slots with the next hot tools.
 * @param {Array<{ id?: number|string, category_slug?: string, category_name?: string, is_hot?: boolean }>} tools
 * @param {number} [limit]
 */
export function pickCommonTools(tools, limit = 6) {
  const list = Array.isArray(tools) ? tools.filter(Boolean) : []
  if (limit <= 0) return []
  const ordered = [...list.filter((t) => t.is_hot), ...list.filter((t) => !t.is_hot)]
  const picked = []
  const seenCats = new Set()

  for (const tool of ordered) {
    if (picked.length >= limit) break
    const cat = tool.category_slug || tool.category_name || `id-${tool.id}`
    if (seenCats.has(cat)) continue
    seenCats.add(cat)
    picked.push(tool)
  }
  for (const tool of ordered) {
    if (picked.length >= limit) break
    if (!picked.includes(tool)) picked.push(tool)
  }
  return picked
}
