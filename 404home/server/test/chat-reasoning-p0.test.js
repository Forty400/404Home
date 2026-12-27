/**
 * Chat reasoning P0 — DeepSeek V4 `reasoning_content` / Ollama `reasoning`
 * streamed as SSE `thinking` events, persisted, and echoed back in tool loops.
 *
 * Maps to docs/spdd/4-测试条例/404home-deepseek-chat-cases.md (TC-R01…R05).
 */
const { describe, it, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const {
  setupTestEnv,
  cleanupDb,
  startServer,
  disableDeepseekUpstream
} = require('./helpers')

const dbFile = setupTestEnv()
disableDeepseekUpstream()

const { seed } = require('../seed')
const { createApp } = require('../app')

seed()
const app = createApp()

let api
let mockServer
let mockBase
let mockRequests = []
let mockHandler = null

function completion({
  content = '',
  reasoning = '',
  reasoningKey = 'reasoning_content',
  toolCalls = [],
  usage = {},
  finish = 'stop',
  model = 'mock-model'
}) {
  const message = { role: 'assistant', content }
  if (reasoning) message[reasoningKey] = reasoning
  if (toolCalls.length) message.tool_calls = toolCalls
  return {
    id: 'cmpl-mock',
    object: 'chat.completion',
    model,
    choices: [{ index: 0, message, finish_reason: finish }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, ...usage }
  }
}

function sseFrames({
  reasoningChunks = [],
  contentChunks = [],
  toolCallChunks = [],
  usage,
  finish = 'stop',
  reasoningKey = 'reasoning_content'
}) {
  const frames = []
  for (const chunk of reasoningChunks) {
    frames.push({ choices: [{ index: 0, delta: { [reasoningKey]: chunk }, finish_reason: null }] })
  }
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
  delete process.env.DEEPSEEK_STUB_REASONING
  delete process.env.DEEPSEEK_THINKING
  delete process.env.DEEPSEEK_REASONING_EFFORT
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

describe('chat reasoning P0 (thinking chain)', () => {
  it('TC-R01: non-stream reasoning_content is exposed separately and persisted', async () => {
    mockHandler = () => ({
      json: completion({
        content: '深圳今天多云，22 度。',
        reasoning: '用户问天气，先想想需要查什么……',
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 }
      })
    })

    const { token } = await registerFresh(`reason${Date.now()}@example.com`)
    const res = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '深圳天气怎么样' }
    })

    assert.equal(res.status, 200)
    assert.equal(res.data.message.content, '深圳今天多云，22 度。')
    assert.equal(res.data.message.reasoning, '用户问天气，先想想需要查什么……')

    const hist = await api.request('GET', `/api/chat/sessions/${res.data.sessionId}/messages`, { token })
    const last = hist.data.messages[hist.data.messages.length - 1]
    assert.equal(last.role, 'assistant')
    assert.equal(last.reasoning, '用户问天气，先想想需要查什么……')
  })

  it('TC-R02: stream emits thinking events before deltas; done carries joined reasoning', async () => {
    mockHandler = () => ({
      sse: sseFrames({
        reasoningChunks: ['用户想看', '推荐…'],
        contentChunks: ['推荐 ', 'DeepSeek。'],
        usage: { prompt_tokens: 12, completion_tokens: 18, total_tokens: 30 }
      })
    })

    const { token } = await registerFresh(`reasonstream${Date.now()}@example.com`)
    const before = Date.now()
    const res = await api.requestStream('POST', '/api/chat/completions/stream', {
      token,
      body: { message: '推荐个 AI 助手' }
    })
    assert.equal(res.status, 200)
    assert.ok(Date.now() >= before)

    const types = res.events.map((e) => e.type)
    const lastThinkIdx = types.lastIndexOf('thinking')
    const firstDeltaIdx = types.indexOf('delta')
    assert.ok(res.events.some((e) => e.type === 'thinking'), 'expected thinking events')
    assert.ok(lastThinkIdx < firstDeltaIdx, 'thinking must arrive before the answer delta')

    const thinkingText = res.events
      .filter((e) => e.type === 'thinking')
      .map((e) => e.content)
      .join('')
    assert.equal(thinkingText, '用户想看推荐…')

    const done = res.events.find((e) => e.type === 'done')
    assert.equal(done.message.reasoning, '用户想看推荐…')
    assert.equal(done.message.content, '推荐 DeepSeek。')

    const sessionId = res.events[0].sessionId
    const hist = await api.request('GET', `/api/chat/sessions/${sessionId}/messages`, { token })
    const last = hist.data.messages[hist.data.messages.length - 1]
    assert.equal(last.reasoning, '用户想看推荐…')
  })

  it('TC-R03: agent loop echoes reasoning_content back on the tool_calls assistant turn', async () => {
    mockHandler = (_body, n) => {
      if (n === 1) {
        return {
          sse: sseFrames({
            reasoningChunks: ['先检索工具库'],
            finish: 'tool_calls',
            usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
            toolCallChunks: [
              {
                index: 0,
                id: 'call_r1',
                type: 'function',
                function: { name: 'search_tools', arguments: '{"keyword":"DeepSeek"}' }
              }
            ]
          })
        }
      }
      return {
        sse: sseFrames({
          reasoningChunks: ['根据结果作答'],
          contentChunks: ['找到了 DeepSeek。'],
          usage: { prompt_tokens: 80, completion_tokens: 12, total_tokens: 92 }
        })
      }
    }

    const { token } = await registerFresh(`reasonloop${Date.now()}@example.com`)
    const res = await api.requestStream('POST', '/api/chat/completions/stream', {
      token,
      body: { message: '查一下 DeepSeek 这个工具' }
    })
    assert.equal(res.status, 200)

    assert.equal(mockRequests.length, 2)
    const assistantMsg = mockRequests[1].body.messages.find((m) => m.role === 'assistant' && m.tool_calls)
    assert.ok(assistantMsg, 'expected assistant tool_calls turn in second request')
    assert.equal(assistantMsg.reasoning_content, '先检索工具库')

    const done = res.events.find((e) => e.type === 'done')
    const streamed = res.events.filter((e) => e.type === 'thinking').map((e) => e.content).join('')
    assert.equal(done.message.content, '找到了 DeepSeek。')
    assert.equal(done.message.reasoning, '先检索工具库\n\n根据结果作答')
    assert.equal(streamed, done.message.reasoning)
    assert.equal(done.message.prompt_tokens, 120)
    assert.equal(done.message.completion_tokens, 22)
  })

  it('TC-R04: Ollama-style `reasoning` field works in both stream and non-stream', async () => {
    mockHandler = (_body, n) => {
      if (n === 1) {
        return {
          json: completion({
            content: '非流式回答',
            reasoning: 'Ollama 的思考',
            reasoningKey: 'reasoning',
            usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 }
          })
        }
      }
      return {
        sse: sseFrames({
          reasoningKey: 'reasoning',
          reasoningChunks: ['Ollama ', '流式思考'],
          contentChunks: ['流式回答'],
          usage: { prompt_tokens: 5, completion_tokens: 6, total_tokens: 11 }
        })
      }
    }

    const { token } = await registerFresh(`reasonollama${Date.now()}@example.com`)
    const r1 = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '非流式思考测试', useTools: false }
    })
    assert.equal(r1.status, 200)
    assert.equal(r1.data.message.reasoning, 'Ollama 的思考')
    assert.equal(r1.data.message.content, '非流式回答')

    const r2 = await api.requestStream('POST', '/api/chat/completions/stream', {
      token,
      body: { message: '流式思考测试', useTools: false }
    })
    const done = r2.events.find((e) => e.type === 'done')
    assert.equal(done.message.reasoning, 'Ollama 流式思考')
    assert.equal(done.message.content, '流式回答')
    assert.equal(done.message.prompt_tokens, 5)
    assert.equal(done.message.completion_tokens, 6)
  })

  it('TC-R05: thinking / reasoning_effort env vars are forwarded only when configured', async () => {
    mockHandler = () => ({
      json: completion({ content: 'ok', usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
    })
    const { token } = await registerFresh(`reasonenv${Date.now()}@example.com`)

    await api.request('POST', '/api/chat/completions', { token, body: { message: '默认参数', useTools: false } })
    assert.equal(mockRequests[0].body.thinking, undefined)
    assert.equal(mockRequests[0].body.reasoning_effort, undefined)

    process.env.DEEPSEEK_THINKING = 'disabled'
    process.env.DEEPSEEK_REASONING_EFFORT = 'low'
    await api.request('POST', '/api/chat/completions', { token, body: { message: '关闭思考', useTools: false } })
    assert.deepEqual(mockRequests[1].body.thinking, { type: 'disabled' })
    assert.equal(mockRequests[1].body.reasoning_effort, 'low')
  })
})
