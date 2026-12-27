/**
 * Agent evaluation P0 — golden set integrity + computeMetrics formulas.
 * Maps to docs/spdd/4-测试条例/404home-deepseek-chat-cases.md §TC-E01..E03.
 */
const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setupTestEnv, cleanupDb } = require('./helpers')

const dbFile = setupTestEnv()
delete process.env.EMBEDDING_API_KEY
delete process.env.EMBEDDING_STUB
process.env.SMART_SEARCH_RERANK = '0'

const { seed } = require('../seed')
const { db } = require('../db')
const { computeMetrics, buildStubPlan } = require('../scripts/eval-agent')
const { TOOL_NAMES } = require('../services/llm/tools')

const golden = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'eval', 'agent-golden.json'), 'utf8')
)

before(() => {
  seed()
})

after(() => {
  cleanupDb(dbFile)
})

describe('agent eval P0', () => {
  it('TC-E01: golden has 15 cases with the agreed distribution and valid slugs', () => {
    assert.equal(Array.isArray(golden), true)
    assert.equal(golden.length, 15)
    const ids = new Set(golden.map((g) => g.id))
    assert.equal(ids.size, 15)

    const countBy = {}
    for (const g of golden) countBy[g.category] = (countBy[g.category] || 0) + 1
    assert.deepEqual(countBy, {
      'single-step-retrieval': 5,
      'retrieval-then-detail': 4,
      'tag-listing': 2,
      'no-tool-direct-answer': 2,
      'vague-description': 2
    })

    const allSlugs = new Set(db.prepare('SELECT slug FROM tools').all().map((r) => r.slug))
    for (const g of golden) {
      assert.ok(g.query && g.query.trim(), `${g.id} query required`)
      assert.ok(g.id && g.category, `${g.id} id/category required`)
      assert.ok(Array.isArray(g.expectTools), `${g.id} expectTools must be array`)
      for (const name of g.expectTools) {
        assert.ok(TOOL_NAMES.includes(name), `${g.id} unknown tool ${name}`)
      }
      assert.ok(Array.isArray(g.mustIncludeSlugs), `${g.id} mustIncludeSlugs must be array`)
      for (const slug of g.mustIncludeSlugs) {
        assert.ok(allSlugs.has(slug), `${g.id} slug not in seeded tools: ${slug}`)
      }
      assert.equal(typeof g.minSteps, 'number')
      if (g.mustNotCallTools) assert.equal(g.expectTools.length, 0)
      else assert.ok(g.expectTools.length >= 1, `${g.id} needs expectTools`)
    }
  })

  it('TC-E02: computeMetrics applies the documented formulas', () => {
    const goldenSubset = [
      { id: 'A', expectTools: ['search_tools'], minSteps: 1, mustIncludeSlugs: ['deepseek'] },
      {
        id: 'B',
        expectTools: ['search_tools', 'get_tool_detail'],
        minSteps: 2,
        mustIncludeSlugs: ['kimi']
      },
      { id: 'C', expectTools: [], minSteps: 1, mustIncludeSlugs: [], mustNotCallTools: true },
      { id: 'D', expectTools: ['search_tools'], minSteps: 1, mustIncludeSlugs: ['ollama'] }
    ]
    const cases = [
      {
        id: 'A',
        steps: 2,
        trace: [
          {
            name: 'search_tools',
            result: { ok: true, tools: [{ slug: 'deepseek' }, { slug: 'kimi' }, { slug: 'doubao' }] }
          }
        ],
        content: '推荐 DeepSeek',
        latency_ms: 100,
        cost_cents: 1,
        truncated: false,
        error: null
      },
      {
        id: 'B',
        steps: 2,
        trace: [{ name: 'search_tools', result: { ok: true, tools: [{ slug: 'kimi' }] } }],
        content: 'Kimi 适合长文本对话',
        latency_ms: 200,
        cost_cents: 2,
        truncated: false,
        error: null
      },
      {
        id: 'C',
        steps: 1,
        trace: [],
        content: '我是 404Home 助手',
        latency_ms: 50,
        cost_cents: 1,
        truncated: false,
        error: null
      },
      {
        id: 'D',
        steps: 5,
        trace: [{ name: 'search_tools', result: { ok: true, tools: [{ slug: 'chatgpt' }] } }],
        content: '',
        latency_ms: 500,
        cost_cents: 4,
        truncated: true,
        error: 'timeout'
      }
    ]
    const m = computeMetrics(cases, goldenSubset, {
      maxSteps: 5,
      slugNames: new Map([
        ['deepseek', 'DeepSeek'],
        ['kimi', 'Kimi'],
        ['ollama', 'Ollama']
      ])
    })
    // A: ok · B: missing get_tool_detail → fail · C: no call → ok · D: ok
    assert.equal(m.tool_selection_acc, 0.75)
    // only B has minSteps >= 2; it did not call get_tool_detail → 0/1
    assert.equal(m.multi_step_rate, 0)
    // A hit by trace top-3, B hit by content text, D miss → 2/3
    assert.equal(m.final_hit_at_3, 0.6667)
    assert.equal(m.avg_steps, 2.5)
    assert.equal(m.p95_latency_ms, 500)
    assert.equal(m.avg_cost_cents, 2)
    assert.equal(m.step_limit_rate, 0.25)
    assert.equal(m.error_rate, 0.25)
    assert.deepEqual(m.counts, { total: 4, toolSelection: 4, multiStep: 1, hit: 3 })
  })

  it('TC-E03: multi-step cases pass only when all expected tools were called', () => {
    const goldenSubset = [
      { id: 'M', expectTools: ['search_tools', 'get_tool_detail'], minSteps: 2, mustIncludeSlugs: [] }
    ]
    const okCase = {
      id: 'M',
      steps: 3,
      trace: [{ name: 'search_tools' }, { name: 'get_tool_detail' }],
      content: 'done',
      latency_ms: 10,
      cost_cents: 0,
      error: null
    }
    const m = computeMetrics([okCase], goldenSubset, { maxSteps: 5 })
    assert.equal(m.multi_step_rate, 1)
    assert.equal(m.tool_selection_acc, 1)
  })

  it('TC-E04: buildStubPlan mirrors each golden case expectation', () => {
    const detail = golden.find((g) => g.id === 'D2')
    const plan = buildStubPlan(detail)
    assert.equal(plan[0].tool_calls[0].name, 'search_tools')
    assert.equal(plan[1].tool_calls[0].name, 'get_tool_detail')
    assert.equal(typeof plan[2].content, 'string')

    const tag = golden.find((g) => g.id === 'T1')
    assert.equal(buildStubPlan(tag)[0].tool_calls[0].name, 'list_tools_by_tag')

    const noTool = golden.find((g) => g.id === 'N1')
    const planNoTool = buildStubPlan(noTool)
    assert.equal(planNoTool.length, 1)
    assert.equal(planNoTool[0].tool_calls, undefined)
    assert.ok(planNoTool[0].content.length > 0)
  })
})
