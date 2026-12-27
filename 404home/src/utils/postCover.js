/** Procedural post cover helpers: topic palette + deterministic numeral. */
export const COVER_TOPICS = ['plugin', 'dev', 'method', 'news']
export const DEFAULT_COVER_TOPIC = 'news'

/**
 * @param {{ topic?: string } | null | undefined} post
 * @returns {'plugin' | 'dev' | 'method' | 'news'}
 */
export function coverTopicOf(post) {
  const topic = post && post.topic
  return COVER_TOPICS.includes(topic) ? topic : DEFAULT_COVER_TOPIC
}

/**
 * Two-digit numeral shown on the cover (article id), e.g. 6 → "06".
 * @param {{ id?: number|string } | null | undefined} post
 */
export function coverNumOf(post) {
  const id = Number(post && post.id)
  if (!Number.isFinite(id) || id <= 0) return '00'
  return String(Math.trunc(id)).padStart(2, '0')
}
