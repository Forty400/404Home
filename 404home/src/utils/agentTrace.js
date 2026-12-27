/** Helpers for the Agent tool-trace panel on /trial (pure, unit-tested). */

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩']

export function stepIndexLabel(i) {
  return CIRCLED[i] || `${i + 1}.`
}

/** Normalize one persisted/streamed trace item into a UI step. */
export function normalizeTraceStep(t, i = 0) {
  const item = t || {}
  const result = item.result || {}
  return {
    id: item.id || `step-${i}`,
    step: item.step || null,
    name: item.name || 'tool',
    args: item.arguments || item.args || {},
    status: result.ok === false ? 'err' : 'ok',
    ms: typeof item.ms === 'number' ? item.ms : null,
    count: typeof result.count === 'number' ? result.count : null,
    error: result.error || ''
  }
}

export function normalizeHistorySteps(trace) {
  return (Array.isArray(trace) ? trace : []).map((t, i) => normalizeTraceStep(t, i))
}

/** Short, single-line argument preview: {"query":"免费 AI 绘画"} */
export function argsText(args, max = 42) {
  let raw = ''
  try {
    raw = JSON.stringify(args || {})
  } catch {
    raw = '{}'
  }
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw
}

/** Result text for a step: running / ok(count) / error. */
export function resultText(step) {
  const s = step || {}
  if (s.status === 'running') return '调用中…'
  if (s.status === 'err') return `失败${s.error ? `：${s.error}` : ''}`
  const parts = []
  if (typeof s.count === 'number') parts.push(`${s.count} 条`)
  else parts.push('完成')
  if (typeof s.ms === 'number') parts.push(`${s.ms}ms`)
  return parts.join(' · ')
}

/** Header label for the collapsible trace block. */
export function stepsLabel(m) {
  const steps = (m && m.agentSteps) || []
  if (!steps.length) return ''
  const running = steps.some((s) => s.status === 'running')
  if (running) return `Agent 轨迹 · 调用中（已 ${steps.length} 步）`
  return `Agent 轨迹 · ${steps.length} 步`
}
