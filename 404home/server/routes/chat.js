const Router = require('koa-router')
const { db } = require('../db')
const { userRequired, authRequired } = require('../middleware/auth')
const { getUser, publicUser, chargeChat } = require('../services/wallet')
const { getConfig, isConfigured } = require('../services/deepseek')
const llm = require('../services/llm')
const { buildAgentSystemPrompt } = require('../services/llm/prompt')

const router = new Router({ prefix: '/api/chat' })

function writeSse(res, obj) {
  if (res.writableEnded || res.destroyed) return false
  res.write(`data: ${JSON.stringify(obj)}\n\n`)
  return true
}

/** tool_trace is stored as JSON text; never let a bad row break history reads. */
function parseToolTrace(raw) {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  try {
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function toolNames(trace) {
  const names = []
  for (const t of trace || []) {
    if (t && t.name && !names.includes(t.name)) names.push(t.name)
  }
  return names
}

/** Shape a chat_messages row for the API: trace JSON -> tools/tool_trace arrays. */
function publicMessageRow(row) {
  const trace = parseToolTrace(row.tool_trace)
  return {
    ...row,
    tools: toolNames(trace),
    tool_trace: trace,
    thinking_ms: Number(row.thinking_ms) || 0
  }
}

/** Shared preflight for completions + stream. Returns { user, text, providerId, useTools } or null after writing ctx error. */
function preflightChat(ctx) {
  const { message, provider: providerId, useTools: rawUseTools } = ctx.request.body || {}
  const text = String(message || '').trim()
  const useTools = rawUseTools === false ? false : llm.toolsEnabled()
  if (!text) {
    ctx.status = 400
    ctx.body = { error: '消息不能为空', code: 'EMPTY_MESSAGE' }
    return null
  }
  if (text.length > 8000) {
    ctx.status = 400
    ctx.body = { error: '消息过长', code: 'MESSAGE_TOO_LONG' }
    return null
  }

  if (providerId) {
    try {
      llm.resolveProvider(providerId)
    } catch (err) {
      ctx.status = err.status || 400
      ctx.body = { error: err.message || '无效的 provider', code: err.code || 'INVALID_PROVIDER' }
      return null
    }
  }

  const user = getUser(ctx.state.user.id)
  if (!user) {
    ctx.status = 401
    ctx.body = { error: '用户不存在或已注销', code: 'USER_GONE' }
    return null
  }
  if (user.balance_cents <= 0) {
    ctx.status = 402
    ctx.body = { error: '余额不足，请联系运营加额', code: 'INSUFFICIENT_BALANCE' }
    return null
  }
  if (!isConfigured() && !llm.isConfigured(providerId)) {
    ctx.status = 503
    ctx.body = { error: 'DeepSeek API Key 未配置', code: 'DEEPSEEK_NOT_CONFIGURED' }
    return null
  }
  if (providerId && !llm.isConfigured(providerId)) {
    ctx.status = 503
    ctx.body = { error: 'DeepSeek API Key 未配置', code: 'DEEPSEEK_NOT_CONFIGURED' }
    return null
  }

  return { user, text, providerId: providerId || undefined, useTools }
}

function ensureSession(userId, sessionId, titleText) {
  if (sessionId) {
    const session = db
      .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, userId)
    if (!session) {
      const err = new Error('会话不存在')
      err.status = 404
      err.code = 'SESSION_NOT_FOUND'
      throw err
    }
    return session
  }
  const title = titleText.slice(0, 40)
  const info = db
    .prepare('INSERT INTO chat_sessions (user_id, title) VALUES (?, ?)')
    .run(userId, title)
  return db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(info.lastInsertRowid)
}

function buildApiMessages(sessionId, text, useTools) {
  const maxHistory = getConfig().maxHistory
  const history = db
    .prepare(
      `SELECT role, content FROM chat_messages
       WHERE session_id = ? AND role IN ('user', 'assistant')
       ORDER BY id DESC LIMIT ?`
    )
    .all(sessionId, maxHistory)
    .reverse()
  return [
    { role: 'system', content: buildAgentSystemPrompt(useTools) },
    ...history,
    { role: 'user', content: text }
  ]
}

/** Admin: usage summary + top users */
router.get('/admin/summary', authRequired, async (ctx) => {
  const totals = db
    .prepare(
      `SELECT
         COUNT(DISTINCT s.id) AS session_count,
         COUNT(m.id) AS message_count,
         COALESCE(SUM(m.prompt_tokens), 0) AS prompt_tokens,
         COALESCE(SUM(m.completion_tokens), 0) AS completion_tokens,
         COALESCE(SUM(m.cost_cents), 0) AS cost_cents
       FROM chat_sessions s
       LEFT JOIN chat_messages m ON m.session_id = s.id`
    )
    .get()

  const byUser = db
    .prepare(
      `SELECT
         u.id AS user_id,
         u.email,
         COUNT(DISTINCT s.id) AS session_count,
         COALESCE(SUM(m.prompt_tokens), 0) AS prompt_tokens,
         COALESCE(SUM(m.completion_tokens), 0) AS completion_tokens,
         COALESCE(SUM(m.cost_cents), 0) AS cost_cents
       FROM users u
       INNER JOIN chat_sessions s ON s.user_id = u.id
       LEFT JOIN chat_messages m ON m.session_id = s.id
       WHERE (u.deleted_at IS NULL OR u.deleted_at = '')
       GROUP BY u.id
       ORDER BY cost_cents DESC
       LIMIT 20`
    )
    .all()

  ctx.body = { totals, byUser }
})

/** Admin: session list */
router.get('/admin/sessions', authRequired, async (ctx) => {
  const q = String(ctx.query.q || '').trim().toLowerCase()
  const limit = Math.min(200, Math.max(1, Number(ctx.query.limit) || 50))
  const params = []
  let where = '1=1'
  if (q) {
    where += ' AND LOWER(IFNULL(u.email, \'\')) LIKE ?'
    params.push(`%${q}%`)
  }
  params.push(limit)
  const sessions = db
    .prepare(
      `SELECT
         s.id,
         s.user_id,
         u.email,
         s.title,
         s.created_at,
         s.updated_at,
         COUNT(m.id) AS message_count,
         COALESCE(SUM(m.prompt_tokens), 0) AS prompt_tokens,
         COALESCE(SUM(m.completion_tokens), 0) AS completion_tokens,
         COALESCE(SUM(m.cost_cents), 0) AS cost_cents
       FROM chat_sessions s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN chat_messages m ON m.session_id = s.id
       WHERE ${where}
       GROUP BY s.id
       ORDER BY s.updated_at DESC
       LIMIT ?`
    )
    .all(...params)
  ctx.body = { sessions }
})

/** Admin: session detail + messages */
router.get('/admin/sessions/:id', authRequired, async (ctx) => {
  const session = db
    .prepare(
      `SELECT s.id, s.user_id, u.email, s.title, s.created_at, s.updated_at
       FROM chat_sessions s
       LEFT JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`
    )
    .get(ctx.params.id)
  if (!session) {
    ctx.status = 404
    ctx.body = { error: '会话不存在', code: 'SESSION_NOT_FOUND' }
    return
  }
  const messages = db
    .prepare(
      `SELECT id, role, content, reasoning, tool_trace, thinking_ms, prompt_tokens, completion_tokens, cost_cents, created_at
       FROM chat_messages WHERE session_id = ? ORDER BY id ASC`
    )
    .all(session.id)
    .map(publicMessageRow)
  const usage = db
    .prepare(
      `SELECT
         COUNT(*) AS message_count,
         COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
         COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
         COALESCE(SUM(cost_cents), 0) AS cost_cents
       FROM chat_messages WHERE session_id = ?`
    )
    .get(session.id)
  ctx.body = { session, messages, usage }
})


router.get('/status', userRequired, async (ctx) => {
  const st = llm.getStatus()
  ctx.body = {
    configured: st.configured,
    model: st.model,
    provider: st.provider,
    providers: st.providers
  }
})

router.get('/sessions', userRequired, async (ctx) => {
  const rows = db
    .prepare(
      `SELECT id, title, created_at, updated_at FROM chat_sessions
       WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50`
    )
    .all(ctx.state.user.id)
  ctx.body = { sessions: rows }
})

router.get('/sessions/:id/messages', userRequired, async (ctx) => {
  const session = db
    .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(ctx.params.id, ctx.state.user.id)
  if (!session) {
    ctx.status = 404
    ctx.body = { error: '会话不存在', code: 'SESSION_NOT_FOUND' }
    return
  }
  const messages = db
    .prepare(
      `SELECT id, role, content, reasoning, tool_trace, thinking_ms, prompt_tokens, completion_tokens, cost_cents, created_at
       FROM chat_messages WHERE session_id = ? ORDER BY id ASC`
    )
    .all(session.id)
    .map(publicMessageRow)
  ctx.body = { session, messages }
})

router.delete('/sessions/:id', userRequired, async (ctx) => {
  const session = db
    .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(ctx.params.id, ctx.state.user.id)
  if (!session) {
    ctx.status = 404
    ctx.body = { error: '会话不存在', code: 'SESSION_NOT_FOUND' }
    return
  }
  db.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(session.id)
  db.prepare('DELETE FROM chat_sessions WHERE id = ?').run(session.id)
  ctx.body = { ok: true, id: session.id }
})

router.post('/completions', userRequired, async (ctx) => {
  const pf = preflightChat(ctx)
  if (!pf) return
  const { user, text, providerId, useTools } = pf
  const { sessionId } = ctx.request.body || {}

  let session
  try {
    session = ensureSession(user.id, sessionId, text)
  } catch (err) {
    ctx.status = err.status || 404
    ctx.body = { error: err.message, code: err.code || 'SESSION_NOT_FOUND' }
    return
  }

  const apiMessages = buildApiMessages(session.id, text, useTools)

  db.prepare(
    `INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'user', ?)`
  ).run(session.id, text)

  let result
  try {
    result = await llm.chat({ provider: providerId, messages: apiMessages, useTools })
  } catch (err) {
    ctx.status = err.status || 502
    ctx.body = { error: err.message || '上游调用失败', code: err.code || 'DEEPSEEK_UPSTREAM' }
    return
  }

  const trace = result.trace || []
  const assistantInfo = db
    .prepare(
      `INSERT INTO chat_messages
        (session_id, role, content, reasoning, tool_trace, thinking_ms, prompt_tokens, completion_tokens, cost_cents)
       VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      session.id,
      result.content,
      result.reasoning || '',
      JSON.stringify(trace),
      0,
      result.usage.prompt_tokens,
      result.usage.completion_tokens,
      result.cost_cents
    )

  let charged = { user, charged_cents: 0 }
  try {
    charged = chargeChat(user.id, result.cost_cents, `msg_${assistantInfo.lastInsertRowid}`)
  } catch (err) {
    // Should be rare (balance raced to 0); still return reply
    if (err.code !== 'INSUFFICIENT_BALANCE') throw err
  }

  db.prepare(
    `UPDATE chat_sessions SET updated_at = datetime('now'), title = CASE
       WHEN title = '新对话' THEN ? ELSE title END WHERE id = ?`
  ).run(text.slice(0, 40), session.id)

  ctx.body = {
    sessionId: session.id,
    message: {
      id: assistantInfo.lastInsertRowid,
      role: 'assistant',
      content: result.content,
      reasoning: result.reasoning || '',
      tools: toolNames(trace),
      tool_trace: trace,
      thinking_ms: 0,
      prompt_tokens: result.usage.prompt_tokens,
      completion_tokens: result.usage.completion_tokens,
      cost_cents: result.cost_cents
    },
    steps: result.steps || 1,
    tool_trace: trace,
    charged_cents: charged.charged_cents,
    user: publicUser(charged.user || getUser(user.id))
  }
})

router.post('/completions/stream', userRequired, async (ctx) => {
  const pf = preflightChat(ctx)
  if (!pf) return
  const { user, text, providerId, useTools } = pf
  const { sessionId } = ctx.request.body || {}

  let session
  try {
    session = ensureSession(user.id, sessionId, text)
  } catch (err) {
    ctx.status = err.status || 404
    ctx.body = { error: err.message, code: err.code || 'SESSION_NOT_FOUND' }
    return
  }

  const apiMessages = buildApiMessages(session.id, text, useTools)

  db.prepare(
    `INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'user', ?)`
  ).run(session.id, text)

  ctx.status = 200
  ctx.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    // Tell Nginx not to buffer this response so thinking/content frames flush immediately.
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive'
  })
  ctx.respond = false

  const res = ctx.res
  const ac = new AbortController()
  const onClose = () => {
    // res 'close' also fires after a normal end(); only a premature close while
    // the stream is still running means the client disconnected (停止生成 / tab closed).
    if (res.writableEnded) return
    try {
      ac.abort()
    } catch {
      /* ignore */
    }
  }
  res.on('close', onClose)

  try {
    writeSse(res, { type: 'meta', sessionId: session.id })

    let result = null
    // Wall time the user spent looking at "思考中…" (first thinking frame -> first answer token).
    let thinkingStartedAt = 0
    let thinkingMs = 0
    for await (const ev of llm.chatStream({
      provider: providerId,
      messages: apiMessages,
      signal: ac.signal,
      useTools
    })) {
      if (ev.type === 'delta') {
        if (thinkingStartedAt && !thinkingMs) {
          thinkingMs = Math.max(1, Date.now() - thinkingStartedAt)
        }
        writeSse(res, { type: 'delta', content: ev.content })
      } else if (ev.type === 'thinking') {
        if (!thinkingStartedAt) thinkingStartedAt = Date.now()
        writeSse(res, { type: 'thinking', content: ev.content })
      } else if (ev.type === 'tool_call') {
        writeSse(res, { type: 'tool_call', step: ev.step, calls: ev.calls })
      } else if (ev.type === 'tool_result') {
        writeSse(res, { type: 'tool_result', step: ev.step, results: ev.results })
      } else if (ev.type === 'result') {
        result = ev
      }
    }

    if (!result || !result.content) {
      writeSse(res, {
        type: 'error',
        error: '上游无内容',
        code: 'DEEPSEEK_UPSTREAM'
      })
      return
    }

    if (thinkingStartedAt && !thinkingMs) {
      thinkingMs = Math.max(1, Date.now() - thinkingStartedAt)
    }

    const trace = result.trace || []
    const assistantInfo = db
      .prepare(
        `INSERT INTO chat_messages
          (session_id, role, content, reasoning, tool_trace, thinking_ms, prompt_tokens, completion_tokens, cost_cents)
         VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        session.id,
        result.content,
        result.reasoning || '',
        JSON.stringify(trace),
        thinkingMs,
        result.usage.prompt_tokens,
        result.usage.completion_tokens,
        result.cost_cents
      )

    let charged = { user, charged_cents: 0 }
    try {
      charged = chargeChat(user.id, result.cost_cents, `msg_${assistantInfo.lastInsertRowid}`)
    } catch (err) {
      if (err.code !== 'INSUFFICIENT_BALANCE') throw err
    }

    db.prepare(
      `UPDATE chat_sessions SET updated_at = datetime('now'), title = CASE
         WHEN title = '新对话' THEN ? ELSE title END WHERE id = ?`
    ).run(text.slice(0, 40), session.id)

    writeSse(res, {
      type: 'done',
      message: {
        id: assistantInfo.lastInsertRowid,
        role: 'assistant',
        content: result.content,
        reasoning: result.reasoning || '',
        tools: toolNames(trace),
        tool_trace: trace,
        thinking_ms: thinkingMs,
        prompt_tokens: result.usage.prompt_tokens,
        completion_tokens: result.usage.completion_tokens,
        cost_cents: result.cost_cents
      },
      steps: result.steps || 1,
      tool_trace: trace,
      charged_cents: charged.charged_cents,
      user: publicUser(charged.user || getUser(user.id))
    })
  } catch (err) {
    // Client closed the stream (停止生成): upstream already aborted, skip trailing SSE.
    if (err?.name !== 'AbortError') {
      try {
        writeSse(res, {
          type: 'error',
          error: err.message || '上游调用失败',
          code: err.code || 'DEEPSEEK_UPSTREAM'
        })
      } catch {
        /* ignore write after close */
      }
    }
  } finally {
    res.off('close', onClose)
    try {
      res.end()
    } catch {
      /* ignore */
    }
  }
})

module.exports = router
