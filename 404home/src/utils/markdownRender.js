import { marked } from 'marked'
import markedKatex from 'marked-katex-extension'
import DOMPurify from 'dompurify'

// GFM + $...$ / $$...$$ math. `output: 'html'` keeps KaTeX markup inside the
// tags DOMPurify allows (MathML fallback is dropped on purpose).
marked.use(
  markedKatex({
    throwOnError: false,
    nonStandard: true,
    strict: 'ignore',
    output: 'html'
  })
)
marked.setOptions({ gfm: true, breaks: true, headerIds: false, mangle: false })

let hooked = false
function ensureHook() {
  if (hooked) return
  hooked = true
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    }
  })
}

/**
 * DeepSeek mixes TeX delimiters \( \) / \[ \] with Markdown; normalize them to
 * $...$ / $$...$$ outside fenced and inline code so both styles render.
 */
export function normalizeMath(src) {
  const parts = String(src || '').split(/(```[\s\S]*?```|`[^`\n]*`)/g)
  return parts
    .map((part, i) => {
      if (i % 2) return part
      return part
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, m) => `\n\n$$\n${m.trim()}\n$$\n\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, m) => `$${m.trim()}$`)
    })
    .join('')
}

/** Markdown -> sanitized HTML string safe for v-html. */
export function renderMarkdown(content) {
  const src = String(content || '')
  if (!src.trim()) return ''
  ensureHook()
  let raw = ''
  try {
    raw = marked.parse(normalizeMath(src))
  } catch {
    raw = ''
  }
  return DOMPurify.sanitize(raw, { ADD_ATTR: ['target', 'rel'] })
}
