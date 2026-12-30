#!/usr/bin/env node
/**
 * AI researcher evaluation (spec 2.11).
 *
 *   node scripts/eval-research.js --stub    # scripted AGENT_STUB_PLAN, offline, CI-safe
 *   node scripts/eval-research.js           # real DeepSeek key (+ web search if configured)
 *
 * Always uses a temp DB (seed included), so it never touches server/data/404home.db.
 * Writes server/data/eval/research-eval-latest.json with the 6 agreed metrics:
 *   source_citation_rate / tool_use_acc / avg_steps / p95_latency_ms / avg_cost_cents / degraded_count
 * env.stub records whether the numbers came from the scripted stub (never quote stub as real).
 */
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')

require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

const argv = process.argv.slice(2)
const STUB = argv.includes('--stub')

if (!process.env.DB_PATH) {
  process.env.DB_PATH = path.join(
    os.tmpdir(),
    `404home-eval-research-${process.pid}-${Date.now()}.db`
  )
}
if (STUB) {
  process.env.DEEPSEEK_STUB = '1'
  delete process.env.WEB_SEARCH_PROVIDER
  delete process.env.TAVILY_API_KEY
  if (!process.env.DEEPSEEK_API_KEY) process.env.DEEPSEEK_API_KEY = 'stub-plan-key'
  process.env.DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'stub-plan-model'
}

const { db } = require('../db')
const { seed } = require('../seed')
const { runResearch, normalizeMode } = require('../services/research/run')
const { isWebSearchAvailable } = require('../services/research/webSearch')

const GOLDEN_PATH = path.join(__dirname, '..', 'data', 'eval', 'research-golden.json')
const OUT_PATH = path.join(__dirname, '..', 'data', 'eval', 'research-eval-latest.json')

function p95(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1))
  return Math.round(sorted[idx])
}

function round(n, d = 4) {
  if (!Number.isFinite(n)) return 0
  const p = 10 ** d
  return Math.round(n * p) / p
}

/**
 * Pure metric computation (exported for tests).
 * cases: [{ id, steps, trace, content, sources, cost_cents, latency_ms, degraded, error }]
 */
function computeResearchMetrics(cases, golden) {
  const byId = new Map((golden || []).map((g) => [g.id, g]))
  const list = cases || []
  const total = list.length
  let citeOk = 0
  let toolOk = 0
  let toolTotal = 0
  let stepsSum = 0
  let costSum = 0
  let degraded = 0
  const latencies = []

  for (const c of list) {
    const g = byId.get(c.id) || {}
    const sources = Array.isArray(c.sources) ? c.sources : []
    const content = String(c.content || '')
    if (sources.length > 0 && /\[\d+\]/.test(content)) citeOk++

    const called = new Set((Array.isArray(c.trace) ? c.trace : []).map((t) => t && t.name).filter(Boolean))
    const expect = Array.isArray(g.expectTools) ? g.expectTools : []
    if (expect.length) {
      toolTotal++
      if (expect.every((n) => called.has(n))) toolOk++
    }
    stepsSum += Number(c.steps) || 0
    costSum += Number(c.cost_cents) || 0
    if (c.degraded) degraded++
    latencies.push(Number(c.latency_ms) || 0)
  }

  return {
    source_citation_rate: total ? round(citeOk / total) : 0,
    tool_use_acc: toolTotal ? round(toolOk / toolTotal) : 0,
    avg_steps: total ? round(stepsSum / total, 2) : 0,
    p95_latency_ms: p95(latencies),
    avg_cost_cents: total ? round(costSum / total, 2) : 0,
    degraded_count: degraded
  }
}

async function main() {
  seed()
  let user = db.prepare('SELECT * FROM users WHERE email = ?').get('eval@404home.test')
  if (!user) {
    const info = db
      .prepare(`INSERT INTO users (email, password_hash, balance_cents) VALUES (?, 'eval', 100000)`)
      .run('eval@404home.test')
    user = { id: Number(info.lastInsertRowid) }
  } else {
    db.prepare('UPDATE users SET balance_cents = 100000 WHERE id = ?').run(user.id)
  }

  const golden = JSON.parse(fs.readFileSync(GOLDEN_PATH, 'utf8'))
  const cases = []
  for (let i = 0; i < golden.length; i++) {
    const g = golden[i]
    const startedAt = Date.now()
    if (STUB && Array.isArray(g.plan)) {
      process.env.AGENT_STUB_PLAN = JSON.stringify(g.plan) + '\n'.repeat(i + 1)
    }
    try {
      const out = await runResearch({
        userId: user.id,
        query: g.query,
        skillId: g.skill,
        mode: g.mode
      })
      const report = out.report
      cases.push({
        id: g.id,
        steps: report.steps,
        trace: report.tool_trace,
        content: report.content_md,
        sources: report.sources,
        cost_cents: report.cost_cents,
        latency_ms: Date.now() - startedAt,
        degraded: report.mode !== normalizeMode(g.mode),
        error: out.error ? out.error.error : null
      })
    } catch (err) {
      cases.push({
        id: g.id,
        steps: 0,
        trace: [],
        content: '',
        sources: [],
        cost_cents: 0,
        latency_ms: Date.now() - startedAt,
        degraded: false,
        error: err.message || String(err)
      })
    }
  }

  const metrics = computeResearchMetrics(cases, golden)
  const payload = {
    generated_at: new Date().toISOString(),
    env: {
      stub: STUB,
      web_available: isWebSearchAvailable(),
      model: process.env.DEEPSEEK_MODEL || ''
    },
    n: golden.length,
    ...metrics,
    cases: cases.map((c) => ({
      id: c.id,
      steps: c.steps,
      tools: (c.trace || []).map((t) => t && t.name).filter(Boolean),
      sources: (c.sources || []).length,
      cost_cents: c.cost_cents,
      latency_ms: c.latency_ms,
      degraded: c.degraded,
      error: c.error
    }))
  }
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  console.log(
    `[eval:research${STUB ? ':stub' : ''}] n=${payload.n} citation=${payload.source_citation_rate} tool=${payload.tool_use_acc} steps=${payload.avg_steps} p95=${payload.p95_latency_ms}ms cost=${payload.avg_cost_cents}c degraded=${payload.degraded_count}`
  )
  console.log(`written: ${OUT_PATH}`)
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}

module.exports = { computeResearchMetrics, main, GOLDEN_PATH, OUT_PATH }
