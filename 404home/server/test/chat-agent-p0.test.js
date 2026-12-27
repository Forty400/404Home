/**
 * Chat agent P0 — function-calling + agent-loop + stream, against a local mock
 * OpenAI-compatible upstream (no real network, no Ollama required).
 *
 * Maps to docs/spdd/4-测试条例/404home-deepseek-chat-cases.md (agent extension).
 */
const { describe, it, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const {
  setupTestEnv,
  cleanupDb,
  startServer,
  disableDeepseekUpstream,
  ledgerByUser
} = require('./helpers')

const dbFile = setupTestEnv()
disableDeepseekUpstream()

const { seed } = require('../seed')
const { createApp } = require('../app')
const { db } = require('../db')

seed()
const app = createApp()

let api
let mockServer
let mockBase
let mockRequests = []
let mockHandler = null

function completion({ content = '', toolCalls = [], usage = {}, finish = 'stop', model = 'mock-model' }) {
  const message = { role: 'assistant', content }
  if (toolCalls.length) message.tool_calls = toolCalls
  return {
    id: 'cmpl-mock',
    object: 'chat.completion',
    model,
    choices: [{ index: 0, message, finish_reason: finish }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, ...usage }
  }
}

function sseFrames({ contentChunks = [], toolCallChunks = [], usage, finish = 'stop' }) {
  const frames = []
  for (const part of toolCallChunks) {
    frames.push({
      choices: [
        {
          index: 0,
          delta: { role: 'assistant', content: '', tool_calls: [part] },
          finish_reason: null
        }
      ]
    })
  }
  for (const chunk of contentChunks) {
    frames.push({ choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] })
  }
  frames.push({ choices: [{ index: 0, delta: {}, finish_reason: finish }] })
  if (usage) frames.push({ choices: [], usage })
  frames.push('[DONE]')
  return frames
}

function startMock() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => {
        raw += c
      })
      req.on('end', () => {
        let body = {}
        try {
          body = JSON.parse(raw || '{}')
        } catch {
          /* keep {} */
        }
        mockRequests.push({ url: req.url, body })
        const out = mockHandler(body, mockRequests.length) || {}
        if (body.stream) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' })
          for (const frame of out.sse || []) {
            res.write(`data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`)
          }
          res.end()
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(out.json || {}))
        }
      })
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, base: `http://127.0.0.1:${port}` })
    })
  })
}

before(async () => {
  const started = await startMock()
  mockServer = started.server
  mockBase = started.base
  api = await startServer(app)
})

after(async () => {
  if (api) await api.close()
  if (mockServer) await new Promise((r) => mockServer.close(r))
  cleanupDb(dbFile)
})

beforeEach(() => {
  mockRequests = []
  mockHandler = null
  delete process.env.DEEPSEEK_STUB
  delete process.env.CHAT_AGENT_MAX_STEPS
  delete process.env.CHAT_AGENT_TOOLS
  // Retrieval inside search_tools must not call the mocked LLM for rerank here.
  process.env.SMART_SEARCH_RERANK = '0'
  process.env.DEEPSEEK_BASE_URL = `${mockBase}/v1`
  process.env.DEEPSEEK_API_KEY = 'test-key'
  process.env.DEEPSEEK_MODEL = 'mock-model'
})

async function registerFresh(email) {
  const cap = await api.request('GET', '/api/user/captcha')
  const reg = await api.request('POST', '/api/user/register', {
    body: {
      email,
      password: 'secret12',
      captchaId: cap.data.captchaId,
      captchaCode: cap.data.debugCode
    }
  })
  assert.equal(reg.status, 200)
  return reg.data
}

describe('chat agent P0 (function calling + loop)', () => {
  it('TC-A01: non-stream loop executes tool, feeds result back, sums usage and bills once', async () => {
    mockHandler = (_body, n) => {
      if (n === 1) {
        return {
          json: completion({
            finish: 'tool_calls',
            usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 },
            toolCalls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'search_tools', arguments: '{"query":"DeepSeek"}' }
              }
            ]
          })
        }
      }
      return {
        json: completion({
          content: '为你找到 DeepSeek：https://chat.deepseek.com',
          usage: { prompt_tokens: 60, completion_tokens: 20, total_tokens: 80 }
        })
      }
    }

    const { user, token } = await registerFresh(`agent${Date.now()}@example.com`)
    const before = user.balance_cents
    const res = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '帮我找一下 DeepSeek 这个工具' }
    })

    assert.equal(res.status, 200)
    assert.match(res.data.message.content, /DeepSeek/)
    assert.equal(res.data.steps, 2)
    assert.equal(res.data.tool_trace.length, 1)
    const trace = res.data.tool_trace[0]
    assert.equal(trace.name, 'search_tools')
    assert.deepEqual(trace.arguments, { query: 'DeepSeek' })
    assert.equal(trace.result.ok, true)
    assert.ok(trace.ms >= 0, 'trace records tool latency in ms')
    assert.ok(trace.result.tools.some((t) => t.slug === 'deepseek'), 'tool hit seeded directory')
    assert.equal(res.data.message.prompt_tokens, 90)
    assert.equal(res.data.message.completion_tokens, 30)
    assert.ok(res.data.charged_cents >= 1)
    assert.equal(res.data.user.balance_cents, before - res.data.charged_cents)
    assert.ok(ledgerByUser(user.id, 'chat').length >= 1)

    assert.equal(mockRequests.length, 2)
    const first = mockRequests[0].body
    assert.ok(Array.isArray(first.tools) && first.tools.length === 3)
    assert.deepEqual(first.tools.map((t) => t.function.name).sort(), [
      'get_tool_detail',
      'list_tools_by_tag',
      'search_tools'
    ])
    assert.equal(first.tool_choice, 'auto')
    const second = mockRequests[1].body
    const assistantMsg = second.messages.find((m) => m.role === 'assistant' && m.tool_calls)
    assert.equal(assistantMsg.tool_calls[0].id, 'call_1')
    const toolMsg = second.messages.find((m) => m.role === 'tool')
    assert.equal(toolMsg.tool_call_id, 'call_1')
    assert.match(toolMsg.content, /"ok":true/)
    assert.match(toolMsg.content, /deepseek/i)
  })

  it('TC-A02: tool error result is returned to the model, loop still finishes', async () => {
    mockHandler = (_body, n) => {
      if (n === 1) {
        return {
          json: completion({
            finish: 'tool_calls',
            usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
            toolCalls: [
              {
                id: 'call_x',
                type: 'function',
                function: { name: 'get_tool_detail', arguments: '{"idOrSlug":"no-such-tool"}' }
              }
            ]
          })
        }
      }
      return {
        json: completion({
          content: '没有找到这个工具，你可以换个关键词再搜。',
          usage: { prompt_tokens: 40, completion_tokens: 12, total_tokens: 52 }
        })
      }
    }

    const { token } = await registerFresh(`agenterr${Date.now()}@example.com`)
    const res = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '看看 no-such-tool 这个工具的详情' }
    })

    assert.equal(res.status, 200)
    assert.match(res.data.message.content, /没有找到/)
    assert.equal(res.data.tool_trace.length, 1)
    assert.equal(res.data.tool_trace[0].result.ok, false)
    assert.match(res.data.tool_trace[0].result.error, /未找到/)
    const toolMsg = mockRequests[1].body.messages.find((m) => m.role === 'tool')
    assert.match(toolMsg.content, /"ok":false/)
    assert.match(toolMsg.content, /未找到/)
  })

  it('TC-A03: stream loop emits tool_call/tool_result + deltas, aggregates fragmented tool_calls', async () => {
    mockHandler = (_body, n) => {
      if (n === 1) {
        return {
          sse: sseFrames({
            finish: 'tool_calls',
            usage: { prompt_tokens: 50, completion_tokens: 15, total_tokens: 65 },
            toolCallChunks: [
              {
                index: 0,
                id: 'call_9',
                type: 'function',
                function: { name: 'search_tools', arguments: '{"query":' }
              },
              { index: 0, function: { arguments: '"Kimi"}' } }
            ]
          })
        }
      }
      return {
        sse: sseFrames({
          contentChunks: ['找到一个合适的工具：', 'Kimi（kimi.moonshot.cn）。'],
          finish: 'stop',
          usage: { prompt_tokens: 70, completion_tokens: 25, total_tokens: 95 }
        })
      }
    }

    const { user, token } = await registerFresh(`agentstream${Date.now()}@example.com`)
    const before = user.balance_cents
    const res = await api.requestStream('POST', '/api/chat/completions/stream', {
      token,
      body: { message: '帮我推荐一个长文本 AI 助手' }
    })

    assert.equal(res.status, 200)
    assert.equal(res.events[0].type, 'meta')
    assert.ok(res.events[0].sessionId)

    const toolCall = res.events.find((e) => e.type === 'tool_call')
    assert.ok(toolCall, 'expected tool_call event')
    assert.equal(toolCall.step, 1)
    assert.equal(toolCall.calls[0].name, 'search_tools')
    assert.deepEqual(toolCall.calls[0].arguments, { query: 'Kimi' })

    const toolResult = res.events.find((e) => e.type === 'tool_result')
    assert.ok(toolResult, 'expected tool_result event')
    assert.equal(toolResult.results[0].result.ok, true)
    assert.equal(toolResult.results[0].result.count, 1)
    assert.equal(toolResult.results[0].result.tools[0].slug, 'kimi')
    assert.ok(toolResult.results[0].ms >= 0, 'tool_result carries ms')

    const deltaText = res.events
      .filter((e) => e.type === 'delta')
      .map((e) => e.content)
      .join('')
    const done = res.events.filter((e) => e.type === 'done')
    assert.equal(done.length, 1)
    assert.equal(deltaText, '找到一个合适的工具：Kimi（kimi.moonshot.cn）。')
    assert.equal(done[0].message.content, deltaText)
    assert.equal(done[0].steps, 2)
    assert.equal(done[0].tool_trace[0].name, 'search_tools')
    assert.equal(done[0].message.prompt_tokens, 120)
    assert.equal(done[0].message.completion_tokens, 40)
    assert.ok(done[0].charged_cents >= 1)
    assert.equal(done[0].user.balance_cents, before - done[0].charged_cents)
    assert.ok(ledgerByUser(user.id, 'chat').length >= 1)

    assert.equal(mockRequests.length, 2)
    assert.equal(mockRequests[0].body.stream, true)
    assert.equal(mockRequests[1].body.stream, true)
    assert.ok(Array.isArray(mockRequests[0].body.tools))
    const toolMsg = mockRequests[1].body.messages.find((m) => m.role === 'tool')
    assert.equal(toolMsg.tool_call_id, 'call_9')
    assert.match(toolMsg.content, /kimi/i)
  })

  it('TC-A04: malformed tool arguments do not crash the loop', async () => {
    mockHandler = (_body, n) => {
      if (n === 1) {
        return {
          json: completion({
            finish: 'tool_calls',
            usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
            toolCalls: [
              {
                id: 'call_bad',
                type: 'function',
                function: { name: 'search_tools', arguments: '{oops' }
              }
            ]
          })
        }
      }
      return {
        json: completion({
          content: '刚才参数格式有误，我重新整理一下：可以告诉我具体想找哪类工具吗？',
          usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 }
        })
      }
    }

    const { token } = await registerFresh(`agentbadargs${Date.now()}@example.com`)
    const res = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '随便找点工具' }
    })

    assert.equal(res.status, 200)
    assert.equal(res.data.tool_trace.length, 1)
    assert.deepEqual(res.data.tool_trace[0].arguments, {})
    assert.equal(res.data.tool_trace[0].result.ok, false)
    assert.match(res.data.tool_trace[0].result.error, /不是合法 JSON/)
    const toolMsg = mockRequests[1].body.messages.find((m) => m.role === 'tool')
    assert.match(toolMsg.content, /不是合法 JSON/)
  })

  it('TC-A05: stops at CHAT_AGENT_MAX_STEPS and forces a final answer with tool_choice:none', async () => {
    process.env.CHAT_AGENT_MAX_STEPS = '2'
    mockHandler = (body, n) => {
      if (body.tool_choice === 'none') {
        return {
          json: completion({
            content: '达到步数上限，先给你一个总结。',
            usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }
          })
        }
      }
      return {
        json: completion({
          finish: 'tool_calls',
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          toolCalls: [
            {
              id: `call_${n}`,
              type: 'function',
              function: { name: 'search_tools', arguments: '{"query":"AI"}' }
            }
          ]
        })
      }
    }

    const { token } = await registerFresh(`agentmax${Date.now()}@example.com`)
    const res = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '一直查一直查' }
    })

    assert.equal(res.status, 200)
    assert.match(res.data.message.content, /总结/)
    assert.equal(res.data.steps, 2)
    assert.equal(res.data.tool_trace.length, 1)
    assert.equal(mockRequests.length, 2)
    const first = mockRequests[0].body
    assert.ok(Array.isArray(first.tools))
    assert.equal(first.tool_choice, 'auto')
    const second = mockRequests[1].body
    assert.ok(Array.isArray(second.tools), 'final call still sends tools')
    assert.equal(second.tool_choice, 'none', 'final call forces text via tool_choice:none')
    assert.equal(res.data.message.prompt_tokens, 30)
    assert.equal(res.data.message.completion_tokens, 15)
  })

  it('TC-A06: useTools:false and CHAT_AGENT_TOOLS=0 skip tools entirely', async () => {
    mockHandler = () => ({
      json: completion({
        content: '直接回答。',
        usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 }
      })
    })

    const { token } = await registerFresh(`agentoff${Date.now()}@example.com`)
    const r1 = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '不用工具', useTools: false }
    })
    assert.equal(r1.status, 200)
    assert.deepEqual(r1.data.tool_trace, [])
    assert.equal(r1.data.steps, 1)
    assert.equal(mockRequests[0].body.tools, undefined)
    assert.equal(mockRequests[0].body.tool_choice, undefined)

    process.env.CHAT_AGENT_TOOLS = '0'
    const r2 = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '全局关闭工具' }
    })
    assert.equal(r2.status, 200)
    assert.equal(mockRequests[1].body.tools, undefined)
    assert.equal(mockRequests[1].body.tool_choice, undefined)
    delete process.env.CHAT_AGENT_TOOLS
  })
})
