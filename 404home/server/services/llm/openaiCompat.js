const fs = require('node:fs')
const { billingFromEnv } = require('./providers')

/* ---------------------------------------------------------------------------
 * AGENT_STUB_PLAN — scripted upstream for tests / `eval:agent --stub`.
 * Value: JSON array (or path to a JSON file) of steps, each either
 *   { tool_calls: [{ name, arguments }] }   or   { content: "..." }
 * Steps are consumed in order per call; the plan ends by repeating its last step.
 * Unset → feature off.
 * ------------------------------------------------------------------------- */
let stubPlanState = { raw: '', plan: null, index: 0 }

function parseStubPlan(raw) {
  try {
    if (fs.existsSync(raw)) return JSON.parse(fs.readFileSync(raw, 'utf8'))
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function nextStubStep() {
  const raw = process.env.AGENT_STUB_PLAN || ''
  if (!raw) return null
  if (stubPlanState.raw !== raw) {
    const parsed = parseStubPlan(raw)
    stubPlanState = { raw, plan: Array.isArray(parsed) ? parsed : null, index: 0 }
  }
  const plan = stubPlanState.plan
  if (!plan || !plan.length) return null
  const step = plan[Math.min(stubPlanState.index, plan.length - 1)]
  stubPlanState.index++
  return step || {}
}

function stubPlanResult(provider, step) {
  const calls = (step.tool_calls || [])
    .filter((c) => c && c.name)
    .map((c, i) => ({
      id: `call_stub_${i + 1}`,
      type: 'function',
      function: {
        name: c.name,
        arguments:
          typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments || {})
      }
    }))
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  return {
    content: calls.length ? '' : String(step.content || ''),
    reasoning: String(step.reasoning || ''),
    tool_calls: calls,
    finish_reason: calls.length ? 'tool_calls' : 'stop',
    model: `stub-plan-${provider.id}`,
    usage,
    cost_cents: 0,
    delayMs: Math.max(0, Number(step.delay_ms) || 0)
  }
}

/** Test-only: wait ms unless the signal aborts first. */
function stubSleep(ms, signal) {
  return new Promise((resolve) => {
    if (!ms || ms <= 0) return resolve()
    const timer = setTimeout(resolve, ms)
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true }
      )
    }
  })
}

function usageToCents(usage, rates) {
  const cfg = rates || billingFromEnv()
  const prompt = Number(usage?.prompt_tokens || 0)
  const completion = Number(usage?.completion_tokens || 0)
  if (prompt <= 0 && completion <= 0) return 0
  const usd =
    (prompt / 1e6) * cfg.inputUsdPerMTok + (completion / 1e6) * cfg.outputUsdPerMTok
  const cny = usd * cfg.usdCny * cfg.markup
  const cents = Math.ceil(cny * 100)
  return Math.max(1, cents)
}

function stubResult(provider) {
  const usage = {
    prompt_tokens: 100,
    completion_tokens: 50,
    total_tokens: 150
  }
  return {
    content: '[stub] 404Home DeepSeek trial reply',
    model: `stub-${provider.id}`,
    usage,
    cost_cents: usageToCents(usage, provider)
  }
}

function normalizeUsage(usage) {
  return {
    prompt_tokens: Number(usage?.prompt_tokens || 0),
    completion_tokens: Number(usage?.completion_tokens || 0),
    total_tokens:
      Number(usage?.total_tokens || 0) ||
      Number(usage?.prompt_tokens || 0) + Number(usage?.completion_tokens || 0)
  }
}

/** OpenAI / DeepSeek / Ollama tool_calls → one normalized shape (arguments always string). */
function normalizeToolCalls(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .map((call, i) => {
      const fn = call?.function || {}
      const name = fn.name || ''
      if (!name) return null
      let args = fn.arguments
      if (typeof args !== 'string') args = JSON.stringify(args ?? {})
      return {
        id: call.id || `call_local_${i}`,
        type: call.type || 'function',
        function: { name, arguments: args }
      }
    })
    .filter(Boolean)
}

/** DeepSeek uses `reasoning_content`; Ollama uses `reasoning`. Return whichever is non-empty. */
function pickReasoning(obj) {
  if (!obj) return ''
  const v = obj.reasoning_content != null ? obj.reasoning_content : obj.reasoning
  return typeof v === 'string' ? v : ''
}

/** Optional thinking controls (DeepSeek V4: thinking + reasoning_effort). Unset = upstream default. */
function thinkingOptions() {
  const mode = String(process.env.DEEPSEEK_THINKING || '').trim().toLowerCase()
  const effort = String(process.env.DEEPSEEK_REASONING_EFFORT || '').trim().toLowerCase()
  const out = {}
  if (mode === 'enabled' || mode === 'disabled') out.thinking = { type: mode }
  if (['none', 'low', 'high', 'max', 'minimal', 'medium'].includes(effort)) out.reasoning_effort = effort
  return out
}

function buildBody(provider, messages, { stream, tools, toolChoice }) {
  const body = { model: provider.model, messages, stream }
  if (Array.isArray(tools) && tools.length) {
    body.tools = tools
    // Only meaningful with tools; 'auto' / 'none' / 'required' pass straight through.
    if (toolChoice) body.tool_choice = toolChoice
  }
  if (stream) body.stream_options = { include_usage: true }
  Object.assign(body, thinkingOptions())
  return body
}

async function chatCompletions(provider, messages, opts = {}) {
  const stubStep = nextStubStep()
  if (stubStep) return stubPlanResult(provider, stubStep)

  if (process.env.DEEPSEEK_STUB === '1') {
    return stubResult(provider)
  }

  if (!provider.apiKey) {
    const err = new Error('DeepSeek API Key 未配置')
    err.status = 503
    err.code = 'DEEPSEEK_NOT_CONFIGURED'
    throw err
  }

  const url = `${provider.baseUrl}/chat/completions`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey}`
    },
    body: JSON.stringify(
      buildBody(provider, messages, { stream: false, tools: opts.tools, toolChoice: opts.toolChoice })
    )
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = data.error?.message || data.message || `LLM 错误 (${res.status})`
    const err = new Error(msg)
    err.status = 502
    err.code = 'DEEPSEEK_UPSTREAM'
    err.upstream = data
    throw err
  }

  const choice = data.choices?.[0]
  const message = choice?.message
  const content = message?.content || ''
  const reasoning = pickReasoning(message)
  const tool_calls = normalizeToolCalls(message?.tool_calls)
  const usage = normalizeUsage(data.usage)
  return {
    content,
    reasoning,
    tool_calls,
    finish_reason: choice?.finish_reason || null,
    model: data.model || provider.model,
    usage,
    cost_cents: usageToCents(usage, provider)
  }
}

/** Merge one streamed tool_call delta chunk into the per-index accumulator. */
function mergeToolCallDelta(acc, part, pos) {
  const idx = Number.isInteger(part?.index) ? part.index : pos
  let cur = acc.get(idx)
  if (!cur) {
    cur = { id: '', type: 'function', function: { name: '', arguments: '' } }
    acc.set(idx, cur)
  }
  if (part?.id) cur.id = cur.id || part.id
  if (part?.type) cur.type = part.type
  const fn = part?.function || {}
  if (fn.name) {
    // Providers send the full name in one chunk; guard against repeats, allow fragments.
    if (!cur.function.name) cur.function.name = fn.name
    else if (fn.name !== cur.function.name && !cur.function.name.endsWith(fn.name)) {
      cur.function.name += fn.name
    }
  }
  if (typeof fn.arguments === 'string') cur.function.arguments += fn.arguments
}

/**
 * Async generator: yields { type:'delta', content } while streaming and finally
 * { type:'result', content, tool_calls, finish_reason, usage, model, cost_cents }.
 */
async function* chatStream(provider, messages, { signal, tools, toolChoice } = {}) {
  const stubStep = nextStubStep()
  if (stubStep) {
    const full = stubPlanResult(provider, stubStep)
    if (full.delayMs) await stubSleep(full.delayMs, signal)
    if (full.content && !signal?.aborted) {
      const chunks = full.content.match(/[\s\S]{1,12}/g) || [full.content]
      for (const part of chunks) {
        if (signal?.aborted) break
        yield { type: 'delta', content: part }
      }
    }
    yield {
      type: 'result',
      content: signal?.aborted ? '' : full.content,
      reasoning: full.reasoning,
      tool_calls: signal?.aborted ? [] : full.tool_calls,
      finish_reason: signal?.aborted ? 'aborted' : full.finish_reason,
      model: full.model,
      usage: full.usage,
      cost_cents: full.cost_cents
    }
    return
  }

  if (process.env.DEEPSEEK_STUB === '1') {
    const full = stubResult(provider)
    const parts = ['[stub] ', '404Home ', 'DeepSeek ', 'trial ', 'reply']
    const reasoningParts = ['正在整理 404Home ', '工具库里的条目…']
    const stubReasoning = process.env.DEEPSEEK_STUB_REASONING === '1'
    if (stubReasoning) {
      for (const part of reasoningParts) {
        if (signal?.aborted) break
        yield { type: 'reasoning', content: part }
      }
    }
    for (const part of parts) {
      if (signal?.aborted) break
      yield { type: 'delta', content: part }
    }
    const content = signal?.aborted
      ? parts.join('').slice(0, Math.max(1, Math.floor(parts.join('').length / 2)))
      : full.content
    // Stub: fixed usage even on abort so billing tests stay deterministic
    yield {
      type: 'result',
      content,
      reasoning: stubReasoning ? reasoningParts.join('') : '',
      tool_calls: [],
      finish_reason: 'stop',
      model: full.model,
      usage: full.usage,
      cost_cents: full.cost_cents
    }
    return
  }

  if (!provider.apiKey) {
    const err = new Error('DeepSeek API Key 未配置')
    err.status = 503
    err.code = 'DEEPSEEK_NOT_CONFIGURED'
    throw err
  }

  const url = `${provider.baseUrl}/chat/completions`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey}`
    },
    body: JSON.stringify(buildBody(provider, messages, { stream: true, tools, toolChoice })),
    signal
  })

  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const msg = data.error?.message || data.message || `LLM 错误 (${res.status})`
    const err = new Error(msg)
    err.status = 502
    err.code = 'DEEPSEEK_UPSTREAM'
    err.upstream = data
    throw err
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let reasoning = ''
  let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  let model = provider.model
  let finishReason = null
  const toolAcc = new Map()

  try {
    while (true) {
      if (signal?.aborted) break
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const raw = trimmed.slice(5).trim()
        if (!raw || raw === '[DONE]') continue
        let payload
        try {
          payload = JSON.parse(raw)
        } catch {
          continue
        }
        if (payload.model) model = payload.model
        if (payload.usage) usage = normalizeUsage(payload.usage)
        const choice = payload.choices?.[0]
        const delta = choice?.delta || {}
        if (delta.tool_calls && Array.isArray(delta.tool_calls)) {
          delta.tool_calls.forEach((part, pos) => mergeToolCallDelta(toolAcc, part, pos))
        }
        const thinkChunk = pickReasoning(delta)
        if (thinkChunk) {
          reasoning += thinkChunk
          yield { type: 'reasoning', content: thinkChunk }
        }
        if (delta.content) {
          content += delta.content
          yield { type: 'delta', content: delta.content }
        }
        if (choice?.finish_reason) finishReason = choice.finish_reason
      }
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      /* ignore */
    }
  }

  // No usage from upstream: approximate from content length (documented shortcut)
  if (!usage.prompt_tokens && !usage.completion_tokens && content) {
    // shortcut: no upstream usage on abort/partial, charge 0 until upgrade to tokenizer
    usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  }

  const tool_calls = normalizeToolCalls(
    [...toolAcc.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, call]) => call)
  )

  yield {
    type: 'result',
    content,
    reasoning,
    tool_calls,
    finish_reason: finishReason,
    model,
    usage,
    cost_cents: usageToCents(usage, provider)
  }
}

module.exports = {
  chatCompletions,
  chatStream,
  usageToCents,
  stubResult,
  normalizeToolCalls,
  normalizeUsage,
  pickReasoning,
  thinkingOptions
}
