# 规范 · DeepSeek 对话与计费

- Status: active
- Related ADR: `docs/spdd/2-adr决策/ADR-20261015-portfolio-freeze.md`；**`ADR-20261109-trial-sse-llm-adapter.md`（流式 + 适配层）**；**`ADR-20261224-agent-tool-loop.md`（站内只读 Agent 工具闭环）**
- Related canvas: `docs/spdd/canvases/20261109-trial-sse-llm-adapter.md`；`docs/spdd/canvases/20261013-portfolio-tech-showcase.md`
- Related handoff: `docs/spdd/canvases/20261109-portfolio-ai-highlights-HANDOFF.md`
- Related tests: `3-测试边界/404home-deepseek-chat.md` · `4-测试条例/404home-deepseek-chat-cases.md`
- Code tests: `404home/server/test/chat-billing-p0.test.js`、`chat-stream-p0.test.js`、`chat-agent-p0.test.js`、`chat-reasoning-p0.test.js`、`chat-abort-p0.test.js`、`chat-history-p0.test.js`、**`agent-tools-p0.test.js`、`eval-agent-p0.test.js`**；前端 `src/utils/markdownRender.spec.js`、**`src/utils/agentTrace.spec.js`**
- Updated: 2026-12-28（工具层同源 `shared/agent-tool-specs.json` + `{ok}`/4KB/`ms`、末步 `tool_choice:'none'`、`eval:agent` 评测与前端 Agent 轨迹；此前 2026-12-24 思考链 + 滚动 + 停止生成）
- Source confidence: high（非流式 + SSE 流式 P0 已落地；见 ADR-20261109）

## 1. Scope

服务端代理 LLM（OpenAI 兼容）、会话持久化、按 token 扣费；**含 SSE 流式**（ADR-20261109）；**含 function-calling 与 agent loop（2026-12-24）**；**含思考链（thinking）流式展示与持久化（2026-12-24）**；**含客户端中断（停止生成）不落库不扣费与对话页滚动规范（2026-12-24）**。不含后台审计 UI（见 `404home-admin-chats.md`）；不含 Multi-Agent / ChatBI。

## 2. Rules

1. **仅服务端**调用 OpenAI 兼容 `/chat/completions`；前端禁止直连任何 LLM 域名。
2. 默认 provider=`deepseek`、模型 `deepseek-flash`，可用 env 覆盖；允许第二 OpenAI 兼容 provider（见 ADR-20261109）。
3. `POST /api/chat/completions`（user JWT）：创建/续会话 → 调上游 → 计费 → 返回 assistant + 新余额（**保留作兼容与回归**）。
4. `POST /api/chat/completions/stream`（user JWT）：SSE；事件 `meta` / `delta` / `done` / `error`；**流正常结束后**写 assistant 并 `chargeChat`。
5. 另提供 `GET /api/chat/sessions`、`GET /api/chat/sessions/:id/messages`；表 `chat_sessions` / `chat_messages`。
6. 计费：百万 token 单价（USD）× `USD_CNY` × `BILLING_MARKUP` → 分，向上取整；有用量时**最少 1 分**。
7. 扣费流：余额 > 0 才可调用 → 算费 → 更新余额（≥0）+ ledger（reason `chat`）+ 消息；禁止负余额。
8. 错误码：`INSUFFICIENT_BALANCE`、`DEEPSEEK_NOT_CONFIGURED`（及上游失败显式错误）；禁止静默失败。
9. Trial.vue / `useTrialChat` 优先走 **stream**；Key 仅服务器 env，禁止提交仓库。
10. 测试/CI：`DEEPSEEK_STUB=1` 时不发起外网；流式 Stub 须多帧 delta + 固定 usage；生产禁止依赖 Stub 充当真实上游。
11. **Function calling**：默认开启；env `CHAT_AGENT_TOOLS=0` 全局关闭，请求体 `useTools:false` 单次关闭。只读三工具：`search_tools` / `get_tool_detail` / `list_tools_by_tag`（`server/services/llm/tools.js`）。**工具 schema 单一来源 `shared/agent-tool-specs.json`**：站内 OpenAI function（`{type:'function',function:spec}`）与 `mcp-server` 的 MCP `inputSchema: spec.parameters` 读同一份，禁止再手写第二份。参数：`search_tools({query,limit?})`（`smartSearch({q,rerank:true})` 同源）、`get_tool_detail({idOrSlug})`（纯数字按 id，否则按 slug，仅 `enabled=1`）、`list_tools_by_tag({tag})`（忽略大小写包含匹配，≤10 条）。返回统一信封：成功 `{ok:true,...payload}`、失败 `{ok:false,error}`；`executeTool` 永不 throw（未知工具 / 缺参 / 非法 JSON / 异常 catch 都返回 `{ok:false}`）。`toToolContent(output)` 序列化后按 UTF-8 字节数判 >4096 截断为 `{ok,truncated:true,preview}`；每步执行耗时记 `trace[].ms`。
12. **Agent loop**（`server/services/llm/agent.js`）：多轮「模型 → tool_calls → 执行 → role:tool → 模型」；最多 `CHAT_AGENT_MAX_STEPS`（**默认 5**，上限 8）步。**末步仍带 `tools` 但 `tool_choice:'none'`**（不再用 `tools:undefined`）强制出终稿；若模型仍返回 tool_calls 则不再执行并标记 `truncated:true`。`llm.chat` / `llm.chatStream` 未显式传 `useTools` 时不带工具（rerank 等内部调用不受影响）。`AGENT_STUB_PLAN`（JSON 数组或文件路径）仅测试/评测用：按步回放 `{tool_calls:[{name,arguments}]}` 或 `{content}`，耗尽后重复最后一步。
13. SSE 事件：`meta` / `delta` / `tool_call` / `tool_result` / `done` / `error`；`done` 附 `steps` 与 `tool_trace`；非流式响应同样附 `steps`、`tool_trace`。前端对未知事件必须透传不报错。
14. 计费：多轮 usage 累加后**单次** `chargeChat`；只持久化最终 assistant 文本，`tool` 消息不落库。
15. 上游：请求体按需带 `tools`，流式带 `stream_options.include_usage`（DeepSeek / Ollama `/v1` 均支持）；流式 `delta.tool_calls` 按 `index` 分片拼接，`id` 缺失时本地补 `call_local_*`。
16. **思考链（thinking）**：OpenAI 兼容响应中思考文本与正文分离——DeepSeek V4 用 `delta.reasoning_content` / `message.reasoning_content`，Ollama 用 `delta.reasoning` / `message.reasoning`，统一由 `pickReasoning()` 读取；思考内容**不得**混入 `content`，也不得影响计费口径（思考 token 已包含在 `completion_tokens`）。
17. 流式思考：`openaiCompat.chatStream` 产出 `{type:'reasoning'}` 事件，`agent.js` 转为 SSE `thinking` 事件 `{type:'thinking', content}`，按到达顺序先于正文 `delta` 发出。多轮 agent 的各轮思考用 `\n\n` 连接（流式事件与 `done.message.reasoning` 逐字符一致）。
18. **DeepSeek V4 + tools 回传约束**：请求携带 `tools` 时，历史 assistant 的 `reasoning_content` 必须原样回传，否则上游 400；`applyToolCalls` 在 assistant(tool_calls) 消息上附带 `reasoning_content`（其它 OpenAI 兼容服务会忽略该字段）。不带 `tools` 的历史 assistant 消息不回传思考内容。
19. 持久化与展示：`chat_messages.reasoning`（默认 `''`，旧库由 `migrateChatSchema` ALTER 补齐）；`/api/chat/sessions/:id/messages` 返回 `reasoning`。`Trial.vue` 仿 DeepSeek/豆包：流式思考时展开「思考中…」，首个正文 token 到达自动折叠并记录耗时，显示「已深度思考（用时 x 秒）」，可点击展开/收起；用户手动展开后不再自动折叠。上游不返回思考字段时无 `thinking` 事件，前端零变化。
20. 思考控制：默认不向上游传思考参数（DeepSeek V4 默认开启 thinking）；env `DEEPSEEK_THINKING=enabled|disabled`、`DEEPSEEK_REASONING_EFFORT=low|high|max`（或 `none`）可选透传；`DEEPSEEK_STUB_REASONING=1` 仅本地 stub 测试用。
21. **客户端中断 / 停止生成**：流式路由监听 `res` 的 `close`（仅 `!res.writableEnded` 视为提前断开）→ `ac.abort()` 取消上游 fetch；中断走 catch 且不写错误帧、**不写 assistant 消息、不扣费**（已插入的 user 消息保留）；`writeSse` 写入前检查 `writableEnded || destroyed`。开发环境 `vue.config.js` 代理需在 `onProxyReq` 监听 `res` `close` 并 `proxyReq.destroy()`，否则 8080 代理会吞掉浏览器的断开，后端继续生成并扣费。
22. **对话页滚动**：`.chat-shell` 固定高度 `clamp(420px, 70vh, 660px)`，`.messages` 是唯一滚动容器（`min-height: 0`）；`scrollBottom(force)` 由 `autoFollow` 标志控制（`.messages` 的 `@scroll.passive="onListScroll"` 在距底 ≤80px 时置真，用户上翻则置假），流式期间只要 `autoFollow` 为真就强制贴底——**不能用单次增长阈值判断**，真实 DeepSeek 一帧多 token 会单次增长 >80px 导致永久停止跟随；发送消息 / 切换会话 / 首次加载用 `force=true`；首次加载须等 `ready` 置真、聊天 DOM 挂载后再滚到底。输入区 `.composer-actions` 竖排「停止生成 / 生成中…」，避免按钮挤占换行。
23. **历史持久化**：`chat_messages.tool_trace`（JSON 文本，默认 `''`）与 `chat_messages.thinking_ms`（INTEGER，默认 0）由 `migrateChatSchema` 自动 ALTER；流式路由在首个 `thinking` 帧记时、首个 `delta` 帧结算 `thinking_ms`（最小 1ms，非流式为 0）；`/api/chat/sessions/:id/messages` 先经 `publicMessageRow` 把 `tool_trace` 解析为 `tool_trace` 数组与 `tools` 名称数组，并返回 `thinking_ms`；`done.message` 同样携带 `tools` / `thinking_ms`。前端 `openSession` 据此恢复「已调用工具：…」「已深度思考（用时 x 秒）」。
24. **Markdown 渲染**：assistant 正文经 `src/utils/markdownRender.js`（marked 4 + marked-katex-extension + DOMPurify，`output:'html'`、`nonStandard:true`、`~~headerIds`）→ `DOMPurify.sanitize` 后交给 `MarkdownView.vue` `v-html`；支持 GFM 标题/粗体/列表/表格/代码块/链接（新窗口 `target=_blank rel=noopener noreferrer`）与 `$…$`、`$$…$$` 及 DeepSeek 常用的 `\(…\)`、`\[…\]`（代码块/行内代码内不做替换）。用户消息保持纯文本 `pre-wrap`；`thinkLabel` 用时最小显示 0.1 秒。第三方依赖仅前端打包，不进入服务端。
25. **SSE 穿透 Nginx**：流式响应必须带 `X-Accel-Buffering: no`；线上 `/api/` 反代需 `proxy_buffering off; proxy_cache off; proxy_read_timeout 300s; proxy_send_timeout 300s;`（见 `scripts/nginx-404home.conf`），否则思考/正文帧会被攒批、长回答可能 504。
26. **工具层同源（2026-12-28）**：`shared/agent-tool-specs.json` 是唯一 schema 来源；`tools.js` 的 `TOOL_DEFINITIONS` 必须等于 `specs.map(s=>({type:'function',function:s}))`；`mcp-server/index.js` 读同一文件生成 `{name,description,inputSchema:spec.parameters}`。`search_tools` 必须调用 `smartSearch({q,rerank:true})`（无 embedding 时自然走 `keywordFallback`，`{ok:true,degraded:true,mode:'keyword'}`）；响应 `tools[].summary` ≤120 字。业务改动顺序：先改 specs → 同步测试 `agent-tools-p0` → 再改实现。
27. **Agent 评测（2026-12-28）**：`server/data/eval/agent-golden.json` 15 条（单步检索 5 / 检索→详情 4 / 按标签 2 / 不该调工具 2 / 模糊描述 2），字段 `{id,query,category,expectTools,expectFirstTool,minSteps,mustIncludeSlugs,mustNotCallTools}`；`server/scripts/eval-agent.js` 提供真 key（`npm run eval:agent` → `agent-eval-latest.json`）与 `--stub`（`eval:agent:stub` → `agent-eval-stub.json`，临时库 + stub 向量，不碰本地主库）。`computeMetrics(cases,golden)` 为纯函数并单测；指标：`tool_selection_acc`（expectTools ⊆ 实际调用集合；mustNotCallTools 为 0 调用）、`multi_step_rate`（minSteps≥2 子集）、`final_hit_at_3`（最后一次 search_tools top-3 含任一 mustIncludeSlugs 或终稿文本含其 slug/name）、`avg_steps`、`p95_latency_ms`、`avg_cost_cents`、`step_limit_rate`、`error_rate`。输出必须带 `env:{embedding,rerank,degradedCount}`；**`env.embedding=false` 时的数字不得写进简历/文档的“双路召回”口径**。`buildAgentSystemPrompt(useTools)` 抽在 `server/services/llm/prompt.js`，路由与评测共用。
28. **前端 Agent 轨迹（2026-12-28）**：`useTrialChat.js` 消费 SSE `tool_call`（建 running step）/`tool_result`（按 id 回填 `ok|err`、`ms`、`count`、`error`），`done` 后用 `message.tool_trace` 以服务端为准覆盖；历史回放 `openSession` 用 `normalizeHistorySteps(m.tool_trace)` 恢复。`Trial.vue` 在 assistant 气泡上方渲染可折叠「Agent 轨迹 · N 步」；流式调用中默认展开、结束自动折叠（用户点开即 `stepsPinned` 不再折叠）。工具名数组 `m.tools` 仅在无 `agentSteps` 时兜底显示。

## 3. Examples

**Good**

- 无 Key 返回 `DEEPSEEK_NOT_CONFIGURED`；余额 0 拒绝调用。
- 用户问「推荐写作工具」→ 模型调 `search_tools` → 依据工具结果回答并给出链接；SSE 先发 `tool_call/tool_result` 再流式输出正文。
- 思考模型（DeepSeek V4 / qwen3）→ SSE 先发 `thinking` 增量再发 `delta`；页面先流式展示思考、正文开始后自动折叠为「已深度思考（用时 x 秒）」；刷新历史仍可展开查看。

**Bad**

- 浏览器带 DeepSeek Key 直连；扣成负余额；模型编造工具信息；工具异常导致整个流 500；把思考内容塞进正文 `content`；带 `tools` 多轮时丢弃 `reasoning_content` 导致上游 400；把 `reasoning` 字段误当作 DeepSeek 的 `reasoning_content` 取值（应两者都兼容）。
- 用户点「停止生成」后后端仍把答案写库并扣费；长对话把输入框顶出屏幕、新回复流式时看不见；绕过 Vue 响应式导致流式期间 DOM 不动、结束后一次性刷新；用 80px 增长阈值决定是否跟随导致快流式永久掉队；刷新后丢失工具标签与思考耗时；直接 `v-html` 渲染未消毒的 Markdown。

## 4. Enforcement

- Code anchors：`server/services/llm/`（`openaiCompat.js` / `tools.js` / `agent.js` / `index.js`）、`deepseek.js`（委托）、`routes/chat.js`（含 `/completions/stream`）、`wallet`、`Trial.vue` / `useTrialChat`、`vue.config.js`（dev 代理断开传导）、`src/components/MarkdownView.vue` / `src/utils/markdownRender.js`、`scripts/nginx-404home.conf`
- 与 wallet / architecture 交叉检查；自动化 `chat-billing-p0` + `chat-stream-p0` + `chat-agent-p0` + `chat-reasoning-p0` + `chat-abort-p0` + `chat-history-p0` + `src/utils/markdownRender.spec.js`
