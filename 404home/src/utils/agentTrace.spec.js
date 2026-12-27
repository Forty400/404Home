import { describe, it, expect } from 'vitest'
import {
  stepIndexLabel,
  normalizeTraceStep,
  normalizeHistorySteps,
  argsText,
  resultText,
  stepsLabel
} from './agentTrace'

describe('agentTrace helpers', () => {
  it('normalizes a successful trace item with ms and count', () => {
    const s = normalizeTraceStep(
      {
        id: 'call_1',
        name: 'search_tools',
        arguments: { query: '免费 AI 绘画' },
        result: { ok: true, count: 5, tools: [] },
        step: 1,
        ms: 320
      },
      0
    )
    expect(s).toMatchObject({
      id: 'call_1',
      name: 'search_tools',
      status: 'ok',
      ms: 320,
      count: 5,
      step: 1
    })
    expect(resultText(s)).toBe('5 条 · 320ms')
    expect(argsText(s.args)).toContain('免费 AI 绘画')
    expect(stepIndexLabel(0)).toBe('①')
    expect(stepIndexLabel(11)).toBe('12.')
  })

  it('normalizes a failed trace item and exposes its error', () => {
    const s = normalizeTraceStep({
      id: 'c2',
      name: 'get_tool_detail',
      arguments: { idOrSlug: 'nope' },
      result: { ok: false, error: '未找到' },
      ms: 4
    })
    expect(s.status).toBe('err')
    expect(resultText(s)).toBe('失败：未找到')
  })

  it('history normalization tolerates missing arrays and old rows without ms', () => {
    expect(normalizeHistorySteps(null)).toEqual([])
    const [s] = normalizeHistorySteps([
      { name: 'search_tools', arguments: { query: 'x' }, result: { ok: true, count: 2 } }
    ])
    expect(s.ms).toBeNull()
    expect(resultText(s)).toBe('2 条')
  })

  it('labels running and finished traces', () => {
    expect(
      stepsLabel({
        streaming: true,
        agentSteps: [{ status: 'running' }, { status: 'ok' }]
      })
    ).toBe('Agent 轨迹 · 调用中（已 2 步）')
    expect(stepsLabel({ streaming: false, agentSteps: [{ status: 'ok' }] })).toBe('Agent 轨迹 · 1 步')
    expect(stepsLabel({ agentSteps: [] })).toBe('')
  })
})
