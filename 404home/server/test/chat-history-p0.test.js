/**
 * Chat history P0 — tool_trace + thinking_ms are persisted so refresh keeps
 * the "已调用工具" label and the "已深度思考（用时 x 秒）" timer.
 *
 * Maps to docs/spdd/4-测试条例/404home-deepseek-chat-cases.md (TC-H01…H02).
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

function toolCallPart(id, name, args) {
  return {
    index: 0,
    id,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) }
  }
}

function sseFrames({ reasoningChunks = [], contentChunks = [], toolCallChunks = [], usage, finish = 'stop' }) {
  const frames = []
  for (const chunk of reasoningChunks) {
    frames.push({ choices: [{ index: 0, delta: { reasoning_content: chunk }, finish_reason: null }] })
  }
  for (const part of toolCallChunks) {
    frames.push({
      choices: [
        { index: 0, delta: { role: 'assistant', content: '', tool_calls: [part] }, finish_reason: null }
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

function completion({ content = '', reasoning = '', toolCalls = [], usage = {} }) {
  const message = { role: 'assistant', content }
  if (reasoning) message.reasoning_content = reasoning
  if (toolCalls.length) message.tool_calls = toolCalls
  return {
    id: 'cmpl-mock',
    object: 'chat.completion',
    model: 'mock-model',
    choices: [{ index: 0, message, finish_reason: toolCalls.length ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, ...usage }
  }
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

describe('chat history persistence P0', () => {
  it('TC-H01: stream persists tool names + thinking duration, returned on history load', async () => {
    mockHandler = (_body, n) => {
      if (n === 1) {
        return {
          sse: sseFrames({
            reasoningChunks: ['先检索工具库'],
            finish: 'tool_calls',
            usage: { prompt_tokens: 30, completion_tokens: 8, total_tokens: 38 },
            toolCallChunks: [toolCallPart('call_h1', 'search_tools', { keyword: '写作', limit: 3 })]
          })
        }
      }
      return {
        sse: sseFrames({
          reasoningChunks: ['根据结果作答'],
          contentChunks: ['推荐蛙蛙写作。'],
          usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 }
        })
      }
    }

    const { token } = await registerFresh(`histstream${Date.now()}@example.com`)
    const res = await api.requestStream('POST', '/api/chat/completions/stream', {
      token,
      body: { message: '推荐写作工具' }
    })
    assert.equal(res.status, 200)

    const done = res.events.find((e) => e.type === 'done')
    assert.deepEqual(done.message.tools, ['search_tools'])
    assert.ok(done.message.thinking_ms >= 1, 'stream done should carry measured thinking_ms')
    assert.equal(done.tool_trace.length, 1)
    assert.equal(done.tool_trace[0].name, 'search_tools')

    const sessionId = res.events[0].sessionId
    const hist = await api.request('GET', `/api/chat/sessions/${sessionId}/messages`, { token })
    const last = hist.data.messages[hist.data.messages.length - 1]
    assert.equal(last.role, 'assistant')
    assert.deepEqual(last.tools, ['search_tools'])
    assert.equal(last.tool_trace.length, 1)
    assert.equal(last.tool_trace[0].arguments.keyword, '写作')
    assert.ok(last.thinking_ms >= 1)
    assert.equal(last.reasoning, '先检索工具库\n\n根据结果作答')
  })

  it('TC-H02: non-stream also persists tool names for history reload', async () => {
    mockHandler = (_body, n) => {
      if (n === 1) {
        return {
          json: completion({
            reasoning: '需要查工具',
            toolCalls: [
              { id: 'call_h2', type: 'function', function: { name: 'search_tools', arguments: '{"keyword":"图片"}' } }
            ],
            usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 }
          })
        }
      }
      return {
        json: completion({
          content: '推荐即梦。',
          reasoning: '整理结果',
          usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 }
        })
      }
    }

    const { token } = await registerFresh(`histjson${Date.now()}@example.com`)
    const res = await api.request('POST', '/api/chat/completions', {
      token,
      body: { message: '推荐图片生成工具' }
    })
    assert.equal(res.status, 200)
    assert.deepEqual(res.data.message.tools, ['search_tools'])
    assert.equal(res.data.message.thinking_ms, 0)

    const hist = await api.request('GET', `/api/chat/sessions/${res.data.sessionId}/messages`, { token })
    const last = hist.data.messages[hist.data.messages.length - 1]
    assert.deepEqual(last.tools, ['search_tools'])
    assert.equal(last.tool_trace[0].name, 'search_tools')
    assert.equal(last.reasoning, '需要查工具\n\n整理结果')
    assert.equal(last.content, '推荐即梦。')
  })
})
