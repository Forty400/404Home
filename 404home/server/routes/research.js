const Router = require('koa-router')
const { db } = require('../db')
const { userRequired } = require('../middleware/auth')
const { getUser, publicUser } = require('../services/wallet')
const llm = require('../services/llm')
const { SKILLS } = require('../config/research-skills')
const { isWebSearchAvailable } = require('../services/research/webSearch')
const { runResearch, parseReportRow } = require('../services/research/run')
const {
  toMarkdown,
  toWordHtml,
  safeFilename,
  contentDisposition
} = require('../services/research/export')

const router = new Router({ prefix: '/api/research' })

function dailyLimit() {
  const n = Number(process.env.RESEARCH_DAILY_LIMIT)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 20
}

function timeoutMs() {
  const n = Number(process.env.RESEARCH_TIMEOUT_MS)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 120000
}

function usedToday(userId) {
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM research_reports
       WHERE user_id = ? AND created_at >= date('now')`
    )
    .get(userId).n
}

function writeSse(res, obj) {
  if (res.writableEnded || res.destroyed) return false
  res.write(`data: ${JSON.stringify(obj)}\n\n`)
  return true
}

function fail(ctx, status, error, code) {
  ctx.status = status
  ctx.body = { error, code }
}

/** GET /api/research/meta — skills, availability, quota, balance */
router.get('/meta', userRequired, async (ctx) => {
  const user = getUser(ctx.state.user.id)
  if (!user) return fail(ctx, 401, '用户不存在或已注销', 'USER_GONE')
  ctx.body = {
    skills: SKILLS,
    available: { site: true, web: isWebSearchAvailable() },
    dailyLimit: dailyLimit(),
    usedToday: usedToday(user.id),
    llmConfigured: llm.isConfigured(),
    user: publicUser(user)
  }
})

/** POST /api/research/runs — SSE research run */
router.post('/runs', userRequired, async (ctx) => {
  const body = ctx.request.body || {}
  const query = String(body.query || '').trim()
  if (!query) return fail(ctx, 400, '研究主题不能为空', 'EMPTY_QUERY')
  if (query.length > 2000) return fail(ctx, 400, '研究主题过长（最多 2000 字）', 'QUERY_TOO_LONG')

  const user = getUser(ctx.state.user.id)
  if (!user) return fail(ctx, 401, '用户不存在或已注销', 'USER_GONE')
  if (user.balance_cents <= 0) return fail(ctx, 402, '余额不足，请联系运营加额', 'INSUFFICIENT_BALANCE')
  if (!llm.isConfigured()) {
    return fail(ctx, 503, 'DeepSeek API Key 未配置', 'DEEPSEEK_NOT_CONFIGURED')
  }

  const running = db
    .prepare(
      `SELECT id FROM research_reports
       WHERE user_id = ? AND status = 'running' AND created_at > datetime('now', '-10 minutes')
       LIMIT 1`
    )
    .get(user.id)
  if (running) return fail(ctx, 409, '你已有一个研究在进行中，请等它结束', 'RESEARCH_BUSY')
  if (usedToday(user.id) >= dailyLimit()) {
    return fail(ctx, 429, `今日研究次数已用完（${dailyLimit()} 次），明天再来`, 'RESEARCH_DAILY_LIMIT')
  }

  ctx.status = 200
  ctx.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive'
  })
  ctx.respond = false

  const res = ctx.res
  const ac = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      ac.abort()
    } catch {
      /* ignore */
    }
  }, timeoutMs())
  const onClose = () => {
    if (res.writableEnded) return
    try {
      ac.abort()
    } catch {
      /* ignore */
    }
  }
  res.on('close', onClose)

  try {
    const out = await runResearch({
      userId: user.id,
      query,
      skillId: body.skill,
      mode: body.mode,
      signal: ac.signal,
      emit: (ev) => writeSse(res, ev)
    })
    if (out.error) {
      writeSse(res, { type: 'error', error: out.error.error, code: out.error.code })
    } else if (out.report.status === 'done') {
      writeSse(res, {
        type: 'done',
        report: out.report,
        charged_cents: out.charged_cents,
        user: out.user
      })
    } else if (out.report.status === 'stopped') {
      writeSse(res, {
        type: 'error',
        error: timedOut ? '研究超时，已保留已生成的部分内容' : '已停止生成，保留已生成的部分内容',
        code: timedOut ? 'RESEARCH_TIMEOUT' : 'RESEARCH_STOPPED',
        report: out.report
      })
    } else {
      writeSse(res, { type: 'error', error: '上游无内容', code: 'DEEPSEEK_UPSTREAM' })
    }
  } catch (err) {
    if (err?.name !== 'AbortError') {
      try {
        writeSse(res, {
          type: 'error',
          error: err.message || '研究失败',
          code: err.code || 'RESEARCH_ERROR'
        })
      } catch {
        /* ignore write after close */
      }
    }
  } finally {
    clearTimeout(timer)
    res.off('close', onClose)
    try {
      res.end()
    } catch {
      /* ignore */
    }
  }
})

/** GET /api/research/reports — own reports */
router.get('/reports', userRequired, async (ctx) => {
  const rows = db
    .prepare(
      `SELECT id, title, query, skill, mode, status, steps, cost_cents, created_at, updated_at
       FROM research_reports WHERE user_id = ? ORDER BY id DESC LIMIT 50`
    )
    .all(ctx.state.user.id)
  ctx.body = { reports: rows }
})

/** GET /api/research/reports/:id — own report detail */
router.get('/reports/:id', userRequired, async (ctx) => {
  const row = db
    .prepare('SELECT * FROM research_reports WHERE id = ? AND user_id = ?')
    .get(ctx.params.id, ctx.state.user.id)
  if (!row) return fail(ctx, 404, '报告不存在', 'REPORT_NOT_FOUND')
  ctx.body = { report: parseReportRow(row) }
})

/** DELETE /api/research/reports/:id */
router.delete('/reports/:id', userRequired, async (ctx) => {
  const row = db
    .prepare('SELECT id FROM research_reports WHERE id = ? AND user_id = ?')
    .get(ctx.params.id, ctx.state.user.id)
  if (!row) return fail(ctx, 404, '报告不存在', 'REPORT_NOT_FOUND')
  db.prepare('DELETE FROM research_reports WHERE id = ?').run(row.id)
  ctx.body = { ok: true, id: row.id }
})

/** GET /api/research/reports/:id/export?format=md|doc */
router.get('/reports/:id/export', userRequired, async (ctx) => {
  const row = db
    .prepare('SELECT * FROM research_reports WHERE id = ? AND user_id = ?')
    .get(ctx.params.id, ctx.state.user.id)
  if (!row) return fail(ctx, 404, '报告不存在', 'REPORT_NOT_FOUND')
  const report = parseReportRow(row)
  const format = String(ctx.query.format || 'md').toLowerCase()
  if (format !== 'md' && format !== 'doc') {
    return fail(ctx, 400, '仅支持 format=md 或 doc', 'UNSUPPORTED_FORMAT')
  }
  const filename = safeFilename(report.title, report.id, format)
  const fallback = `research-report-${report.id}.${format}`
  ctx.set('Content-Disposition', contentDisposition(filename, fallback))
  if (format === 'md') {
    ctx.set('Content-Type', 'text/markdown; charset=utf-8')
    ctx.body = toMarkdown(report)
  } else {
    ctx.set('Content-Type', 'application/msword; charset=utf-8')
    ctx.body = toWordHtml(report)
  }
})

module.exports = router
