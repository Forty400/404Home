import { describe, it, expect } from 'vitest'
import { normalizeImageUrl, postCoverUrl, toolIconUrl } from './media'

describe('media utils', () => {
  it('accepts uploaded / relative / absolute / data image URLs', () => {
    expect(normalizeImageUrl('/api/uploads/img_1.png')).toBe('/api/uploads/img_1.png')
    expect(normalizeImageUrl('  https://cdn.example.com/a.png  ')).toBe(
      'https://cdn.example.com/a.png'
    )
    expect(normalizeImageUrl('//cdn.example.com/a.png')).toBe('//cdn.example.com/a.png')
    expect(normalizeImageUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA')
  })

  it('rejects empty / text / unsafe URLs', () => {
    expect(normalizeImageUrl('')).toBe('')
    expect(normalizeImageUrl('   ')).toBe('')
    expect(normalizeImageUrl(null)).toBe('')
    expect(normalizeImageUrl('DeepSeek')).toBe('')
    expect(normalizeImageUrl('javascript:alert(1)')).toBe('')
    expect(normalizeImageUrl('data:text/html;base64,AAAA')).toBe('')
    expect(normalizeImageUrl('ftp://example.com/a.png')).toBe('')
  })

  it('reads tool icon and post cover safely', () => {
    expect(toolIconUrl({ icon: '/api/uploads/tool.png' })).toBe('/api/uploads/tool.png')
    expect(toolIconUrl({ icon: '' })).toBe('')
    expect(toolIconUrl(null)).toBe('')
    expect(postCoverUrl({ cover: 'https://example.com/cover.jpg' })).toBe(
      'https://example.com/cover.jpg'
    )
    expect(postCoverUrl({ cover: 'not-a-url' })).toBe('')
    expect(postCoverUrl(undefined)).toBe('')
  })
})
