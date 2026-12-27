// @vitest-environment jsdom
/**
 * Markdown rendering for chat answers — docs/spdd/4-测试条例/404home-deepseek-chat-cases.md TC-H03
 */
import { describe, expect, it } from 'vitest'
import { normalizeMath, renderMarkdown } from './markdownRender'

describe('renderMarkdown', () => {
  it('TC-H03: renders GFM blocks (headings, bold, lists, table, code)', () => {
    const html = renderMarkdown(
      [
        '## 贝叶斯定理',
        '',
        '**核心思想**：用新证据更新概率。',
        '',
        '1. 先验',
        '2. 似然',
        '',
        '| 项 | 含义 |',
        '| --- | --- |',
        '| P(A) | 先验概率 |',
        '',
        '```js',
        'const p = 0.5',
        '```'
      ].join('\n')
    )
    expect(html).toContain('<h2>贝叶斯定理</h2>')
    expect(html).toContain('<strong>核心思想</strong>')
    expect(html).toContain('<ol>')
    expect(html).toContain('<table>')
    expect(html).toContain('<pre>')
    expect(html).toContain('const p = 0.5')
  })

  it('TC-H03: renders $...$ and \\(...\\) inline math plus $$ and \\[...\\] display math', () => {
    const inline = renderMarkdown('条件概率 $P(A|B)$ 与 \\(P(B|A)\\) 不同')
    expect(inline).toContain('class="katex"')
    expect(inline).not.toContain('P(A|B)')

    const display = renderMarkdown('$$\nP(A|B)=\\frac{P(A\\cap B)}{P(B)}\n$$\n\n\\[\nE = mc^2\n\\]')
    expect(display).toContain('katex-display')
    expect(display).not.toContain('\\frac')
    expect(display).not.toContain('E = mc^2')
  })

  it('TC-H03: keeps TeX inside code spans/blocks untouched', () => {
    const src = '`\\(not math\\)`\n\n```\n\\[raw\\]\n```'
    expect(normalizeMath(src)).toBe(src)
  })

  it('TC-H03: sanitizes HTML/XSS and opens links in a new tab', () => {
    const html = renderMarkdown(
      '点 [这里](https://example.com) <script>alert(1)</script><img src="x" onerror="alert(2)">'
    )
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
  })

  it('TC-H03: empty / blank input returns empty string', () => {
    expect(renderMarkdown('')).toBe('')
    expect(renderMarkdown('   \n  ')).toBe('')
  })
})
