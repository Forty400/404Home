import { describe, it, expect } from 'vitest'
import { coverTopicOf, coverNumOf, DEFAULT_COVER_TOPIC } from './postCover'

describe('coverTopicOf', () => {
  it('keeps known topics', () => {
    expect(coverTopicOf({ topic: 'plugin' })).toBe('plugin')
    expect(coverTopicOf({ topic: 'dev' })).toBe('dev')
    expect(coverTopicOf({ topic: 'method' })).toBe('method')
    expect(coverTopicOf({ topic: 'news' })).toBe('news')
  })

  it('falls back to the neutral topic for unknown or missing post', () => {
    expect(coverTopicOf({ topic: 'unknown' })).toBe(DEFAULT_COVER_TOPIC)
    expect(coverTopicOf({})).toBe(DEFAULT_COVER_TOPIC)
    expect(coverTopicOf(null)).toBe(DEFAULT_COVER_TOPIC)
  })
})

describe('coverNumOf', () => {
  it('pads ids to at least two digits', () => {
    expect(coverNumOf({ id: 6 })).toBe('06')
    expect(coverNumOf({ id: '22' })).toBe('22')
    expect(coverNumOf({ id: 123 })).toBe('123')
  })

  it('returns 00 when id is missing or invalid', () => {
    expect(coverNumOf({})).toBe('00')
    expect(coverNumOf({ id: 0 })).toBe('00')
    expect(coverNumOf(null)).toBe('00')
  })
})
