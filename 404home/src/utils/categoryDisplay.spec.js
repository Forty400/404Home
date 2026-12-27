import { describe, expect, it } from 'vitest'
import { orderCategories, shortCategoryName } from './categoryDisplay'

describe('shortCategoryName', () => {
  it('strips the AI prefix and generic suffixes', () => {
    expect(shortCategoryName('AI写作工具')).toBe('写作')
    expect(shortCategoryName('AI图像工具')).toBe('图像')
    expect(shortCategoryName('AI聊天助手')).toBe('聊天')
    expect(shortCategoryName('AI搜索引擎')).toBe('搜索')
    expect(shortCategoryName('AI编程工具')).toBe('编程')
    expect(shortCategoryName('AI开发平台')).toBe('开发')
    expect(shortCategoryName('AI智能体')).toBe('智能体')
    expect(shortCategoryName('AI提示指令')).toBe('提示')
  })

  it('keeps the original text when nothing would remain', () => {
    expect(shortCategoryName('AI')).toBe('AI')
    expect(shortCategoryName('')).toBe('')
  })
})

describe('orderCategories', () => {
  it('puts preferred slugs first and keeps the rest in original order', () => {
    const cats = [
      { slug: 'sidehustle' },
      { slug: 'coding' },
      { slug: 'eval' },
      { slug: 'writing' },
      { slug: 'agent' }
    ]
    expect(orderCategories(cats).map((c) => c.slug)).toEqual([
      'writing',
      'coding',
      'agent',
      'sidehustle',
      'eval'
    ])
  })

  it('tolerates empty or invalid input', () => {
    expect(orderCategories(null)).toEqual([])
    expect(orderCategories([{ slug: 'x' }])).toEqual([{ slug: 'x' }])
  })
})
