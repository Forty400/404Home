/**
 * Agent loop: model → tool_calls → local tools → model … until a final answer.
 * Works against any OpenAI-compatible upstream (DeepSeek, Ollama /v1, mocks).
 *
 * Events yielded by runAgentStream:
 *   { type:'thinking', content }                      chain-of-thought chunks (before/among answer)
 *   { type:'delta', content }                         answer text chunks
 *   { type:'tool_call', step, calls:[{id,name,arguments}] }
 *   { type:'tool_result', step, results:[{id,name,arguments,result,ms}] }
 *   { type:'result', content, reasoning, tool_calls, finish_reason, model, usage, cost_cents, steps, trace }
 *
 * Step budget: maxSteps (default 5, env CHAT_AGENT_MAX_STEPS, hard cap 8).
 * The last allowed step still sends `tools` but adds `tool_choice:'none'`, forcing
 * the model to write the final answer instead of asking for another tool call.
 */
const { chatCompletions, chatStream, usageToCents } = require('./openaiCompat')
const {
  TOOL_DEFINITIONS,
  getToolDefinitions,
  parseArgs,
  executeTool,
  toToolContent,
  TOOL_NAMES
} = require('./tools')

const MAX_STEPS_DEFAULT = 5
const MAX_STEPS_CAP = 8

function toolsEnabled() {
  return process.env.CHAT_AGENT_TOOLS !== '0'
}

function maxStepsOf(override) {
  const n = Number(override || process.env.CHAT_AGENT_MAX_STEPS || MAX_STEPS_DEFAULT)
  if (!Number.isFinite(n) || n < 1) return MAX_STEPS_DEFAULT
  return Math.min(MAX_STEPS_CAP, Math.floor(n))
}

function emptyUsage() {
  return { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
}

function addUsage(total, usage) {
  if (!usage) return
  total.prompt_tokens += Number(usage.prompt_tokens || 0)
  total.completion_tokens += Number(usage.completion_tokens || 0)
  total.total_tokens += Number(usage.total_tokens || 0)
}

function toTraceCall(call) {
  const args = parseArgs(call.function.arguments)
  return { id: call.id, name: call.function.name, arguments: args ?? {} }
}

/** Concatenate per-round reasoning with a blank line so multi-step thinking stays readable. */
function appendReasoning(total, chunk) {
  if (!chunk) return total
  return total ? `${total}\n\n${chunk}` : chunk
}

/** Append assistant(tool_calls) + role:tool results to the conversation. */
async function applyToolCalls(convo, round, trace, step, toolContext) {
  const calls = round.tool_calls || []
  const assistant = {
    role: 'assistant',
    content: round.content || '',
    tool_calls: calls
  }
  // DeepSeek V4 (thinking + tools): every assistant turn must echo reasoning_content back,
  // otherwise the upstream answers 400. Other OpenAI-compatible servers ignore the field.
  if (round.reasoning) assistant.reasoning_content = round.reasoning
  convo.push(assistant)
  const applied = []
  for (const call of calls) {
    const args = parseArgs(call.function.arguments)
    const startedAt = Date.now()
    // executeTool never throws: malformed args / unknown tool / handler errors all come
    // back as { ok:false, error } so the model can read it and recover.
    const output = await executeTool(call.function.name, call.function.arguments, toolContext)
    const ms = Math.max(0, Date.now() - startedAt)
    convo.push({
      role: 'tool',
      tool_call_id: call.id,
      content: toToolContent(output)
    })
    const item = {
      id: call.id,
      name: call.function.name,
      arguments: args ?? {},
      result: output,
      step,
      ms
    }
    trace.push(item)
    applied.push(item)
  }
  return applied
}

function finalResult({ content, reasoning, round, usage, provider, model, steps, trace, truncated }) {
  return {
    content: content || '',
    reasoning: reasoning || '',
    tool_calls: round?.tool_calls || [],
    finish_reason: round?.finish_reason || null,
    model: round?.model || model || provider.model,
    usage,
    cost_cents: usageToCents(usage, provider),
    steps,
    trace,
    ...(truncated ? { truncated: true } : {})
  }
}

/** Non-streaming agent loop. */
async function runAgentChat(provider, messages, { useTools, maxSteps, toolNames, toolContext } = {}) {
  const enabled = !!useTools
  const tools = enabled ? getToolDefinitions(toolNames) : undefined
  const limit = maxStepsOf(maxSteps)
  const convo = [...messages]
  const usage = emptyUsage()
  const trace = []
  let model = provider.model
  let reasoning = ''

  for (let step = 1; step <= limit; step++) {
    const isLast = step === limit
    const round = await chatCompletions(provider, convo, {
      tools,
      toolChoice: enabled ? (isLast ? 'none' : 'auto') : undefined
    })
    addUsage(usage, round.usage)
    reasoning = appendReasoning(reasoning, round.reasoning)
    if (round.model) model = round.model
    if (!round.tool_calls?.length) {
      return finalResult({
        content: round.content,
        reasoning,
        round,
        usage,
        provider,
        model,
        steps: step,
        trace,
        truncated: enabled && isLast
      })
    }
    if (isLast) {
      // tool_choice:'none' should prevent this; if the model still asks for tools, stop here.
      return finalResult({
        content: round.content,
        reasoning,
        round,
        usage,
        provider,
        model,
        steps: step,
        trace,
        truncated: true
      })
    }
    await applyToolCalls(convo, round, trace, step, toolContext)
  }

  // Unreachable: the loop always returns on/before the last step.
  return finalResult({ content: '', reasoning, round: null, usage, provider, model, steps: limit, trace })
}

/** Streaming agent loop. */
async function* runAgentStream(
  provider,
  messages,
  { signal, useTools, maxSteps, toolNames, toolContext } = {}
) {
  const enabled = !!useTools
  const tools = enabled ? getToolDefinitions(toolNames) : undefined
  const limit = maxStepsOf(maxSteps)
  const convo = [...messages]
  const usage = emptyUsage()
  const trace = []
  let model = provider.model
  let reasoning = ''
  let reasoningRounds = 0

  async function* streamRound(toolDefs, toolChoice) {
    let round = null
    let started = false
    for await (const ev of chatStream(provider, convo, { signal, tools: toolDefs, toolChoice })) {
      if (ev.type === 'reasoning') {
        // Mirror appendReasoning(): blank line between steps so streamed text === final reasoning.
        if (!started && reasoningRounds > 0) yield { type: 'thinking', content: '\n\n' }
        started = true
        yield { type: 'thinking', content: ev.content }
      } else if (ev.type === 'delta') {
        yield { type: 'delta', content: ev.content }
      } else if (ev.type === 'result') {
        round = ev
      }
    }
    return round
  }

  for (let step = 1; step <= limit; step++) {
    const isLast = step === limit
    const round = yield* streamRound(tools, enabled ? (isLast ? 'none' : 'auto') : undefined)
    if (!round) throw new Error('上游未返回结果')
    addUsage(usage, round.usage)
    if (round.reasoning) reasoningRounds++
    reasoning = appendReasoning(reasoning, round.reasoning)
    if (round.model) model = round.model

    const calls = round.tool_calls || []
    if (!calls.length) {
      yield {
        type: 'result',
        ...finalResult({
          content: round.content,
          reasoning,
          round,
          usage,
          provider,
          model,
          steps: step,
          trace,
          truncated: enabled && isLast
        })
      }
      return
    }

    if (isLast) {
      // Budget exhausted: emit whatever text came back and do not execute further tools.
      yield {
        type: 'result',
        ...finalResult({
          content: round.content,
          reasoning,
          round,
          usage,
          provider,
          model,
          steps: step,
          trace,
          truncated: true
        })
      }
      return
    }

    yield { type: 'tool_call', step, calls: calls.map(toTraceCall) }
    const applied = await applyToolCalls(convo, round, trace, step, toolContext)
    yield {
      type: 'tool_result',
      step,
      results: applied.map(({ id, name, arguments: args, result, ms }) => ({
        id,
        name,
        arguments: args,
        result,
        ms
      }))
    }
  }
}

module.exports = {
  runAgentChat,
  runAgentStream,
  toolsEnabled,
  maxStepsOf,
  TOOL_NAMES,
  TOOL_DEFINITIONS
}
