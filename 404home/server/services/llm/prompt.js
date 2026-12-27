/**
 * Shared agent system prompt — used by POST /api/chat/completions[/stream]
 * and by scripts/eval-agent.js so evaluation exercises the exact same prompt.
 */
function buildAgentSystemPrompt(useTools) {
  const base = '你是 404Home 提供的 DeepSeek 试用助手，回答简洁有用。'
  const toolHint = useTools
    ? '你可以调用工具检索 404Home 收录的 AI 工具库：涉及找工具、推荐工具或询问某工具信息时，先调用工具再依据结果回答，不要编造工具信息；需要对比、查详情或按标签筛选时可以连续调用多个工具。'
    : ''
  return `${base}${toolHint}`
}

module.exports = { buildAgentSystemPrompt }
