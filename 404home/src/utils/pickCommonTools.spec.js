import { describe, expect, it } from 'vitest'
import { pickCommonTools } from './pickCommonTools'

const tool = (id, cat, hot = false) => ({ id, category_slug: cat, is_hot: hot })

describe('pickCommonTools', () => {
  it('prefers hot tools and spreads across distinct categories before repeating', () => {
    const tools = [
      tool(1, 'chat', true),
      tool(2, 'chat', true),
      tool(3, 'chat', true),
      tool(4, 'writing', true),
      tool(5, 'image', true),
      tool(6, 'office', false),
      tool(7, 'coding', false),
      tool(8, 'search', false)
    ]
    expect(pickCommonTools(tools, 6).map((t) => t.id)).toEqual([1, 4, 5, 6, 7, 8])
  })

  it('repeats hot categories only when distinct categories run out', () => {
    const tools = [
      tool(1, 'chat', true),
      tool(2, 'chat', true),
      tool(3, 'chat', true),
      tool(4, 'chat', true),
      tool(5, 'writing', true),
      tool(6, 'image', true),
      tool(7, 'office', true)
    ]
    expect(pickCommonTools(tools, 6).map((t) => t.id)).toEqual([1, 5, 6, 7, 2, 3])
  })

  it('fills all slots when tools share one category', () => {
    const tools = [tool(1, 'chat', true), tool(2, 'chat', true), tool(3, 'chat', false)]
    expect(pickCommonTools(tools, 5).map((t) => t.id)).toEqual([1, 2, 3])
  })

  it('tolerates empty or invalid input', () => {
    expect(pickCommonTools(null)).toEqual([])
    expect(pickCommonTools([tool(1, 'chat', true)], 0)).toEqual([])
  })
})
