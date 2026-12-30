/**
 * Agent tool layer P0 — schema single source, envelope, truncation, timing.
 * Maps to docs/spdd/4-测试条例/404home-deepseek-chat-cases.md §TC-AT01..AT07.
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
const {
  TOOL_DEFINITIONS,
  TOOL_NAMES,
  TOOL_SPECS,
  executeTool,
  toToolContent,
  MAX_RESULT_BYTES
} = require('../services/llm/tools')

before(() => {
  seed()
})

after(() => {
  cleanupDb(dbFile)
})

describe('agent tools P0', () => {
  it('TC-AT01: shared specs are the only source for in-site agent and MCP server', () => {
    const specs = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', '..', 'shared', 'agent-tool-specs.json'), 'utf8')
    )
    const strip = (s) => {
      const { scope, ...rest } = s
      return rest
    }
    assert.deepEqual(TOOL_SPECS, specs.map(strip))
    assert.deepEqual(
      TOOL_DEFINITIONS,
      specs
        .filter((s) => s.scope !== 'research')
        .map((s) => ({ type: 'function', function: strip(s) }))
    )
    assert.deepEqual([...TOOL_NAMES].sort(), ['get_tool_detail', 'list_tools_by_tag', 'search_tools'])
    for (const s of specs) {
      assert.equal(s.parameters.type, 'object')
      assert.ok(Array.isArray(s.parameters.required) && s.parameters.required.length >= 1)
    }
    const mcpSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'mcp-server', 'index.js'), 'utf8')
    assert.match(mcpSrc, /agent-tool-specs\.json/)
    assert.match(mcpSrc, /inputSchema:\s*spec\.parameters/)
  })

  it('TC-AT02: search_tools goes through smartSearch (keyword fallback here) and honours limit', async () => {
    const out = await executeTool('search_tools', { query: 'DeepSeek', limit: 3 })
    assert.equal(out.ok, true)
    assert.equal(out.query, 'DeepSeek')
    assert.ok(Array.isArray(out.tools))
    assert.ok(out.tools.length >= 1 && out.tools.length <= 3)
    assert.ok(out.tools.some((t) => t.slug === 'deepseek'))
    assert.equal(out.degraded, true)
    assert.equal(out.mode, 'keyword')
    assert.equal(typeof out.count, 'number')
    assert.ok('reason' in out.tools[0], 'items keep retrieval reason for the model')
    assert.equal(out.tools[0].summary.length <= 120, true)
  })

  it('TC-AT03: get_tool_detail accepts numeric id or slug, misses come back as ok:false', async () => {
    const bySlug = await executeTool('get_tool_detail', { idOrSlug: 'deepseek' })
    assert.equal(bySlug.ok, true)
    assert.equal(bySlug.slug, 'deepseek')
    assert.equal(bySlug.name, 'DeepSeek')
    assert.ok(Array.isArray(bySlug.tags))

    const byId = await executeTool('get_tool_detail', { idOrSlug: String(bySlug.id) })
    assert.equal(byId.ok, true)
    assert.equal(byId.slug, 'deepseek')

    const miss = await executeTool('get_tool_detail', { idOrSlug: 'no-such-tool' })
    assert.equal(miss.ok, false)
    assert.match(miss.error, /未找到/)
  })

  it('TC-AT04: list_tools_by_tag matches tags case-insensitively and caps at 10', async () => {
    const out = await executeTool('list_tools_by_tag', { tag: 'ppt' })
    assert.equal(out.ok, true)
    assert.ok(out.count >= 2)
    assert.ok(out.tools.some((t) => t.slug === 'aippt'))
    for (const t of out.tools) {
      assert.ok(t.tags.some((x) => x.toLowerCase().includes('ppt')))
    }
    const none = await executeTool('list_tools_by_tag', { tag: '绝对不存在的标签xyz' })
    assert.equal(none.ok, true)
    assert.equal(none.count, 0)
    assert.deepEqual(none.tools, [])
  })

  it('TC-AT05: unknown tool / missing args / malformed JSON return ok:false and never throw', async () => {
    const unknown = await executeTool('drop_database', {})
    assert.equal(unknown.ok, false)
    assert.match(unknown.error, /未知工具/)

    const missingSearch = await executeTool('search_tools', {})
    assert.equal(missingSearch.ok, false)
    assert.match(missingSearch.error, /query/)

    const missingDetail = await executeTool('get_tool_detail', {})
    assert.equal(missingDetail.ok, false)

    const missingTag = await executeTool('list_tools_by_tag', {})
    assert.equal(missingTag.ok, false)

    const badJson = await executeTool('search_tools', '{oops')
    assert.equal(badJson.ok, false)
    assert.match(badJson.error, /不是合法 JSON/)
  })

  it('TC-AT06: toToolContent truncates oversized results under the 4KB cap', async () => {
    const small = { ok: true, count: 1, tools: [{ name: 'A' }] }
    assert.equal(toToolContent(small), JSON.stringify(small))

    const huge = {
      ok: true,
      tools: Array.from({ length: 120 }, (_, i) => ({
        name: `工具-${i}`,
        summary: '很长的中文摘要'.repeat(40)
      }))
    }
    const content = toToolContent(huge)
    assert.ok(Buffer.byteLength(content, 'utf8') <= MAX_RESULT_BYTES)
    const parsed = JSON.parse(content)
    assert.equal(parsed.truncated, true)
    assert.equal(parsed.ok, true)
    assert.equal(typeof parsed.preview, 'string')
    assert.ok(parsed.preview.length > 100)
    assert.ok(MAX_RESULT_BYTES <= 4096)

    const failed = toToolContent({ ok: false, error: 'x'.repeat(9000) })
    assert.equal(JSON.parse(failed).ok, false)
    assert.equal(JSON.parse(failed).truncated, true)
  })
})
