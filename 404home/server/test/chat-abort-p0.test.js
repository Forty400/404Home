/**
 * Chat abort P0 — client disconnects mid-stream (停止生成 / tab closed):
 * upstream request must be cancelled and nothing persisted or billed.
 *
 * Maps to docs/spdd/4-测试条例/404home-deepseek-chat-cases.md TC-S07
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const dbFile = setupTestEnv()
disableDeepseekUpstream()

const { seed } = require('../seed')
const { createApp } = require('../app')
const { db } = require('../db')

seed()
const app = createApp()

let api = null
let upstream = null
let upstreamBase = ''
let upstreamHits = 0
let upstreamAborted = false
let timers = new Set()

function startMock() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      req.on('data', () => {})
      req.on('end', () => {
        upstreamHits += 1
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        let i = 0
        const timer = setInterval(() => {
          if (res.destroyed || res.writableEnded) return
          i += 1
          const frame = {
            choices: [{ index: 0, delta: { content: `片段${i}` }, finish_reason: null }]
          }
          res.write(`data: ${JSON.stringify(frame)}\n\n`)
        }, 60)
        timers.add(timer)
        res.on('close', () => {
          upstreamAborted = true
          clearInterval(timer)
          timers.delete(timer)
        })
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
  upstream = started.server
  upstreamBase = started.base
  api = await startServer(app)
})

after(async () => {
  for (const t of timers) clearInterval(t)
  timers.clear()
  if (api) await api.close()
  if (upstream) {
    upstream.closeAllConnections?.()
    await new Promise((r) => upstream.close(r))
  }
  cleanupDb(dbFile)
})

beforeEach(() => {
  upstreamHits = 0
  upstreamAborted = false
  delete process.env.DEEPSEEK_STUB
  process.env.DEEPSEEK_BASE_URL = `${upstreamBase}/v1`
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

describe('chat abort P0', () => {
  it('TC-S07: client abort cancels upstream, keeps no assistant row, charges nothing', async () => {
    const { user, token } = await registerFresh(`abort${Date.now()}@example.com`)
    const beforeBalance = user.balance_cents

    const ac = new AbortController()
    const res = await fetch(`${api.base}/api/chat/completions/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ message: '一直讲下去' }),
      signal: ac.signal
    })
    assert.equal(res.status, 200)

    // Wait until at least one delta arrived, then disconnect like 停止生成 does.
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let seen = ''
    while (!seen.includes('"type":"delta"')) {
      const { done, value } = await reader.read()
      assert.equal(done, false, 'stream ended before first delta')
      seen += decoder.decode(value, { stream: true })
    }
    ac.abort()
    await reader.cancel().catch(() => {})

    // Upstream fetch must be aborted (socket closed), not left running.
    for (let i = 0; i < 40 && !upstreamAborted; i++) await sleep(50)
    assert.equal(upstreamAborted, true, 'upstream request should be aborted on client disconnect')

    // Give the route a moment to settle, then assert nothing was saved or billed.
    await sleep(300)
    const rows = db
      .prepare(
        `SELECT m.role FROM chat_messages m
         JOIN chat_sessions s ON s.id = m.session_id
         WHERE s.user_id = ? ORDER BY m.id ASC`
      )
      .all(user.id)
    assert.deepEqual(
      rows.map((r) => r.role),
      ['user'],
      'only the user message should remain; no assistant row'
    )

    const fresh = db.prepare('SELECT balance_cents FROM users WHERE id = ?').get(user.id)
    assert.equal(fresh.balance_cents, beforeBalance, 'balance unchanged on abort')
    assert.equal(ledgerByUser(user.id, 'chat').length, 0, 'no ledger charge on abort')
    assert.equal(upstreamHits, 1)
  })
})
