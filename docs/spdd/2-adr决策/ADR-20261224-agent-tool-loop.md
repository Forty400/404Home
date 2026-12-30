# ADR-20261224 · 站内只读 Agent 工具闭环（function-calling loop）

- Status: accepted
- Date: 2026-12-24
- Deciders: user + AI
- Related: `ADR-20261109-trial-sse-llm-adapter.md`（SSE + LLM 适配层）、`ADR-20261105-tool-rag-mcp.md`（工具 RAG + MCP）、`ADR-20261015-portfolio-freeze.md`（作品集冻结）
- Supersedes: （局部）`ADR-20261015-portfolio-freeze.md` 中「窗口内冻结 … 多模型/Agent」就 **站内只读 Agent 工具闭环** 的禁止条款
- Superseded by:

## Context

`/trial` 已具备 SSE 流式 + 统一 LLM 适配 + 账本计费（ADR-20261109），工具侧已有原始检索条目（ADR-20261105）。但站内模型此前只能用一次性 JSON 检索回答，不能完成「先找、再查详情、按标签列」的多步任务；而同期 MCP 侧另手写了一份工具 schema，与站内 function calling 定义双份漂移。简历需要可讲的 Agent 深度：**工具 schema 单一来源 + 手写 function-calling loop + 可复跑的评测数字**，且不引入新框架、不扩张成 Multi-Agent。

## Decision

1. **手写 function-calling loop，不引 LangChain / LangGraph**：`runAgentChat` / `runAgentStream` 循环调用 OpenAI 兼容 `tools`，每步执行工具、回填 `role:'tool'`，直至模型给终稿或到达步数上限。零新增依赖，每步可单测、可 trace、可面试逐行讲。
2. **三工具、只读、信封统一**：`search_tools({query,limit})` → `smartSearch` 同源检索（keywordFallback / rerank 降级沿用）；`get_tool_detail({idOrSlug})`（数字按 id，否则 slug）；`list_tools_by_tag({tag})`（忽略大小写包含匹配，≤10 条）。成功 `{ok:true,...}`、失败 `{ok:false,error}`；`executeTool` 永不 throw；回填内容 UTF-8 > 4KB 截断为 `{ok,truncated:true,preview,originalBytes}`；trace 记 `ms`。
3. **schema 单一来源**：`shared/agent-tool-specs.json` 同时生成站内 `TOOL_DEFINITIONS`（`type:function`）与 MCP `ListTools` 的 `inputSchema`，删除两份手写维护。
4. **步数上限与收口**：默认 `CHAT_AGENT_MAX_STEPS=5`（上限 8）；末步带 `tools` + `tool_choice:'none'` 强制终稿，模型仍给 `tool_calls` 则不执行、返回 `truncated:true`。`CHAT_AGENT_TOOLS=0` 或 `useTools:false` 立即回旧链路；不新开端点，旧 SSE 端点默认增强。
5. **可复跑评测**：`server/data/eval/agent-golden.json` 15 条（单步检索 / 检索→详情 / 按标签列 / 直接答 / 模糊描述），`server/scripts/eval-agent.js`（`--stub` / `--limit N`）输出 `tool_selection_acc / multi_step_rate / final_hit_at_3 / avg_steps / p95_latency_ms / avg_cost_cents / step_limit_rate / error_rate`，并记录 `env:{embedding,rerank,degradedCount}`。`EMBEDDING_API_KEY` 未配时的数字只算「关键词降级口径」，不得以「双路召回 / RRF / 精排」口径对外引用。**（2026-12-30 更新：本条 `env.embedding` 口径与向量检索前提已被 `ADR-20261230-content-search-fts-tag.md` 取代，评测改记 `env:{mode,rerank,degradedCount}`；工具信封、步数上限、同源机制不变。）**
6. **前端轨迹**：`/trial` 助手消息显示可折叠的 Agent 轨迹（SSE `tool_call` 增量出现、`tool_result` 回填耗时与条数、结束后不自动收起，用户点击后保持展开），历史消息由 `tool_trace` 回放。
7. **仍冻结**：Multi-Agent / Supervisor、ChatBI、联网研究员、A2UI 整套、写操作工具、埋点监控。后续另开 ADR。
8. **证据标准不变**：主张须链到本 ADR + 规范/测试边界/条例更新 + 自动化用例（`agent-tools-p0.test.js`、`chat-agent-p0.test.js`、`eval-agent-p0.test.js`、`agentTrace.spec.js`）。

## Consequences

**Positive**

- 简历可写「三工具同源（站内 function calling 与 MCP 共用 schema + 同一检索链）+ 手写 tool loop + 15 条多步评测集」。
- 工具失败、参数非法、4KB 截断、步数上限都走统一信封，可断言、可观测。
- 不新增依赖、不动表结构，`CHAT_AGENT_TOOLS=0` 可回退。

**Negative / Trade-offs**

- `search_tools` 走 `smartSearch` 后单步多一层 embedding / rerank 调用，延时与成本上升（p95 由评测跟踪）。
- 缺 `EMBEDDING_API_KEY` 时候选召回退化为关键词匹配，评测数字须标注口径；配 key 后需重跑 `reindex:tools` 与 `eval:agent`。
- 轨迹 UI 增加前端状态（`stepsOpen/stepsPinned`），历史回放需与服务端 `tool_trace` 对齐。

## Follow-ups

- [x] 更新 `1-资产规范/404home-deepseek-chat.md`（§2.11/§2.12 重写，新增 §2.26/§2.27/§2.28）、`404home-tool-rag-mcp.md`（§2.9 共用 specs）
- [x] 更新 `3-测试边界/404home-deepseek-chat.md`、`4-测试条例/404home-deepseek-chat-cases.md`（TC-A05 改、TC-AT01~06、TC-E01~04、Traceability）
- [x] 落地代码 + `shared/agent-tool-specs.json` + 测试四套
- [x] 新增 `404home/docs/agent-tool-loop-技术说明.md`
- [~~] ~~配置 `EMBEDDING_API_KEY` → `npm run reindex:tools` → `npm run eval:agent` 回填「双路召回」口径数字~~（作废：ADR-20261230 停用 embedding，改走 FTS5 + tag 并重跑 `eval:agent`）
- [ ] 线上部署验收（`/trial` 真实 key 手测多步 + 轨迹）
