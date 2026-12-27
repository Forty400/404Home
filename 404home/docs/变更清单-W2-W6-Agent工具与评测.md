# 变更清单 · W2 工具层 / W6 评测与文档

> 范围：404Home 站内 Agent（function-calling loop）收尾两部分，对齐「简历三块」里的「三工具同源」与「真实评测数字」。
> 范围：404Home 站内 Agent（function-calling loop）收尾两部分，对齐「简历三块」里的「三工具同源」与「真实评测数字」。
> 状态（2026-12-27）：W1/W2/W5/W6 代码、测试、文档已落地；「真 key 手测 /trial 带精排」与「配置 `EMBEDDING_API_KEY` 后 `env.embedding:true` 的评测」待 key；计划文档（外部路径）已同步并附实施后修订注记。
> 已完成范围外：W5 前端轨迹 UI（`src/utils/agentTrace.js` + `useTrialChat.js` + `Trial.vue`）已做；仍不做新端点 `/api/chat/agent/stream`、`chat_tool_calls` 落库。
> 参考现状：`server/services/llm/agent.js`、`tools.js`、`openaiCompat.js`、`routes/chat.js` 已实现 loop + 计费（当前 `npm test` 83 条全绿）。

---

## 0. 前置依赖（W1 两个小补丁，15 分钟，W6 的 `--stub` 依赖它）

- [x] **0.1 `AGENT_STUB_PLAN`** —— `server/services/llm/openaiCompat.js`
  - 新增读取 `process.env.AGENT_STUB_PLAN`：值是 JSON 字符串或 JSON 文件路径，形如 `[{ "tool_calls": [{ "name": "search_tools", "arguments": {"query":"免费 AI 绘画"} }] }, { "content": "……" }]`。
  - 模块内维护调用计数，`chatCompletions` / `chatStream` 每次都按顺序取一条：含 `tool_calls` 则返回对应 `tool_calls`（无文本），含 `content` 则按流式分片返回文本；计划耗尽后重复最后一条。
  - 仅当 `AGENT_STUB_PLAN` 非空时生效，优先级高于真实上游，不动现有 `DEEPSEEK_STUB` 行为。
- [x] **0.2 `tool_choice` 透传** —— `openaiCompat.js` + `agent.js`
  - `buildBody` 增加 `tool_choice`：仅当真值非空时写入 body。
  - `runAgentChat` / `runAgentStream` 到达 `maxSteps` 时不再用 `tools: undefined` 收口，改为带 `tools` + `tool_choice: 'none'` 发起最后一次调用（效果等价，与计划/面试口径对齐）。

---

## 1. W2 · 工具层与检索链同源（约 1 晚）

### 1.1 新增文件

- [x] **`shared/agent-tool-specs.json`**（仓库根级共享）
  - 结构：`[{ "name": "...", "description": "...", "parameters": { JSON Schema } }]`，三个工具：`search_tools`、`get_tool_detail`、`list_tools_by_tag`。
  - `parameters` 同时作为 OpenAI `function.parameters` 与 MCP `inputSchema`，字段逐字一致：
    - `search_tools`: `{ query: string(必填), limit?: integer 1~8 默认 5 }`
    - `get_tool_detail`: `{ idOrSlug: string(必填) }`
    - `list_tools_by_tag`: `{ tag: string(必填) }`
- [x] **`server/test/agent-tools-p0.test.js`**
  - 用例：① 三个工具正常返回（search 走 `smartSearch` 同源、detail 支持 id 与 slug、tag 忽略大小写）；② 未知工具返回 `{ok:false,error}` 不抛；③ 缺参返回 `{ok:false,error}`；④ 参数非法 JSON 返回 `{ok:false,error}`；⑤ 超 4KB 截断生效（`truncated:true`、`preview` 存在）；⑥ `tools.js` 的 `TOOL_DEFINITIONS` 与 `shared/agent-tool-specs.json` 深等，且 `mcp-server/index.js` 引用同一份 spec。

### 1.2 修改文件

- [x] **`server/services/llm/tools.js`**（主要改造）
  - [x] 从 `shared/agent-tool-specs.json` 生成 `TOOL_DEFINITIONS`（`{type:'function', function: spec}`），删除手写 schema 常量。
  - [x] 删除现有 SQL LIKE `searchTools` 与 `STOP_WORDS` / `searchTerms` 二字切词逻辑（与 `smartSearch.keywordFallback` 重复，留着就站不住「同源」说法）。
  - [x] 重写 `search_tools`：参数 `{query, limit}`；内部 `await smartSearch({ q: query, rerank: true })`（`smartSearch` 为 async，`executeTool` 改 async）；压缩返回：
    `{ ok:true, count, degraded, notice?, tools:[{ id, slug, name, summary(≤120字), tags, reason, url }] }`，按 `limit` 取前 N（智能检索自身 top-N 默认 5，limit 只能缩小）。
  - [x] 重写 `get_tool_detail`：参数 `idOrSlug`，纯数字按 `t.id`，否则按 `t.slug`，只查 `enabled=1`；返回 `{ok:true, id, name, slug, summary, url, tags, pricing, scenario, category, is_hot}`；未找到 `{ok:false, error:'未找到...'}`。
  - [x] 新增 `list_tools_by_tag`：参数 `{tag}`；先 LIKE 粗筛 `enabled=1`，再 `parseTool` 后 `tags.some(x => x.toLowerCase().includes(tag))`；最多 10 条，返回 `{ok:true, count, tools:[{id, slug, name, summary, tags}]}`。
  - [x] 统一信封：成功 `{ok:true, ...payload}`、失败 `{ok:false, error}`（含未知工具、缺参、执行异常 catch）；**`executeTool` 永不 throw**。
  - [x] 新增导出 `toToolContent(output)`：`JSON.stringify` 后按 UTF-8 字节数判断，> 4096 时返回 `JSON.stringify({ ok:true, truncated:true, preview: 字符串前 1200 字 })`，否则原样返回。
- [x] **`server/services/llm/agent.js`**
  - [x] `applyToolCalls` 中 `await executeTool(...)`（工具已异步），回填 `role:'tool'` 内容改用 `toToolContent(output)`。
  - [x] trace 项增加 `ms`（对 `executeTool` 计时），并透传到 `tool_result` 事件（`{id, name, arguments, result, ms}`），为 W5 轨迹条预留字段。
  - [x] 参数解析失败时输出同样走 `{ok:false, error:'工具参数不是合法 JSON'}` 信封（与工具失败一致），修复现有 `{error: ...}` 直出。
- [x] **`mcp-server/index.js`**
  - [x] `ListTools` 改为读取 `shared/agent-tool-specs.json` 生成 `tools`（`{name, description, inputSchema: spec.parameters}`），不再手写 3 个 schema；`CallTool` 的 HTTP 转发逻辑保持不变。
- [x] **`server/test/chat-agent-p0.test.js`**（同步改 6 条旧用例）
  - [x] `search_tools` 的 `arguments`：`{"keyword":...}` → `{"query":...}`（TC-A01、TC-A03、TC-A05）；`get_tool_detail` 的 `{"slug":...}` → `{"idOrSlug":...}`（TC-A02）。
  - [x] 结果断言补 `ok:true`（`trace.result.tools` / `trace.result.count` 路径保留）。
  - [x] 文件头注释里的 `docs/spdd/4-测试条例/404home-deepseek-chat-cases.md` 实际位于工作区 `E:\AAAproject\AI_SPACE\docs\spdd\`（不在 404home 仓库内），注释保持指向该 SPDD 路径即可。

### 1.3 W2 验收

- [x] `cd server && npm test` 全绿（新增用例 + 旧 83 条）。
- [x] 测试环境没有 embedding key：`smartSearch` 走 `keywordFallback`，用例结果确定、无网络（无需 mock）。
- [ ] 真 key 手测 `/trial`：「找一个免费的 AI 绘画工具，并对比两个」→ 至少出现 `search_tools` → `get_tool_detail` 2 步，`search_tools` 结果带精排 `reason`。
- [x] `mcp-server` 仍能列出 3 个工具且参数与站内一致（可用 `stdio` 启动手测或靠 1.1 ⑥ 断言兜底）。

---

## 2. W6 · 评测与文档（约 1 晚 + 真 key 跑数）

### 2.1 新增文件

- [x] **`server/data/eval/agent-golden.json`**（15 条，格式对齐 `smart-search-golden.json` 的仓内习惯）
  - 单条字段：`{ id, query, category, expectTools: [], expectFirstTool, minSteps, mustIncludeSlugs: [], mustNotCallTools: bool }`
  - 分布：单步检索 5 / 检索→详情对比 4 / 按标签列 2 / 不该调工具直接答 2 / 模糊描述 2。
  - 约束：`mustIncludeSlugs` 只用 seed 后真实存在的 slug；每条 `query` 与 `category` 对应。
- [x] **`server/scripts/eval-agent.js`**
  - [x] 真 key 模式（默认）：抽 `buildAgentSystemPrompt()`（从 `routes/chat.js` 的 `buildApiMessages` 拆出，路由与脚本共用），直接 `llm.chat({ messages:[system, user], useTools:true })`（走 `runAgentChat`，不走 HTTP、不写用户/余额表）；逐条 `Date.now()` 计时。
  - [x] `--stub` 模式：设置 `AGENT_STUB_PLAN` 按 golden 期望回放（第一条 search_tools、第二条按需 detail/content），只验脚本与指标公式；输出文件名与真模式隔离：`agent-eval-stub.json`。
  - [x] `--limit N`：先跑前 N 条试水（控制成本）。
  - [x] 输出：`server/data/eval/agent-eval-latest.json`（真）/ `agent-eval-stub.json`（stub），结构：
    `{ mode: 'real'|'stub', model, ts, env:{ embedding: bool, rerank: bool, degradedCount }, n, metrics:{...}, cases:[{ id, query, steps, toolCalls:[{name,args,ms}], latency_ms, cost_cents, hit, error }] }`
  - [x] 指标函数抽成纯函数并导出（供测试与大模型复用）：`computeMetrics(cases, golden)`。
  - [x] 指标口径：
    - `tool_selection_acc`：有 `expectTools` 的 case，实际调用工具集合 ⊇ `expectTools`；`mustNotCallTools` 的 case，0 次调用即算对。
    - `multi_step_rate`：`minSteps ≥ 2` 子集内，实际步数 ≥ `minSteps` 且 `expectTools` 均出现。
    - `final_hit@3`：`mustIncludeSlugs` 非空的 case，最后一次 `search_tools` 返回 top-3 命中任一 slug，或最终回答文本包含对应工具名。
    - `avg_steps` / `p95_latency_ms` / `avg_cost_cents` / `step_limit_rate`（实际步数 ≥ `CHAT_AGENT_MAX_STEPS` 的比例）/ `error_rate`。
- [x] **`server/test/eval-agent-p0.test.js`**
  - [x] 用伪造 trace 验 `computeMetrics` 各公式。
  - [x] 验 golden：15 条、字段齐全、`mustIncludeSlugs` 在当前 seed 库中存在。
  - [x] `--stub` 冒烟（可选，或在 CI 外手动跑）。

### 2.2 修改文件

- [x] **`server/package.json`**：`"eval:agent": "node scripts/eval-agent.js"`、`"eval:agent:stub": "node scripts/eval-agent.js --stub"`。
- [x] **根 `package.json`**：转发 `"eval:agent": "npm --prefix server run eval:agent"`（同 `eval:recall` 写法）。
- [x] **`server/routes/chat.js`**：`buildApiMessages` 的 system prompt 抽成 `buildAgentSystemPrompt(useTools)` 共用（行为不变）。
- [x] **`docs/agent-tool-loop-技术说明.md`**（仓库 `404home/docs/` 下，新增）
  - 流程图（用户消息 → preflight → loop → 工具执行/回填 → 终稿 → 落库/计费）；
  - **实际** SSE 事件表：`meta / thinking / tool_call{calls[]} / tool_result / delta / done / error`，载荷字段照 `chat.js` 现状写；
  - 三工具 schema 摘要 + 「与 MCP 同一份 `shared/agent-tool-specs.json`」；
  - 降级链：无 embedding → `keywordFallback`；rerank 失败 → RRF；工具失败回填 `{ok:false}` 继续；步数上限 `tool_choice:'none'` 收口；
  - 计费口径（多步 usage 累加一次 `chargeChat`）；
  - 指标定义 + `agent-eval-latest.json` 真实数字（**数字最后回填**）。
- [x] **SPDD 规范追加**（工作区 `E:\AAAproject\AI_SPACE\docs\spdd\1-资产规范\404home-deepseek-chat.md`，现有 §2.11–2.15 已描述 agent loop，在其后续写 §2.23 起）
  - 工具定义单一来源 `shared/agent-tool-specs.json`（站内 function calling 与 MCP `inputSchema` 共用）；三工具入参/出参与 `ok` 信封、4KB 截断、`ms` 计时；
  - `search_tools` 走 `smartSearch` 同源检索（含 keywordFallback / rerank 降级）、`get_tool_detail` 支持 id/slug、`list_tools_by_tag`；
  - 末步改为 `tool_choice:'none'` 收口（替换旧「不带 tools 调用」表述）；`AGENT_STUB_PLAN` 仅测试/评测用；
  - 评测集 `agent-golden.json` 与指标口径、`eval:agent` 脚本两种模式；
  - 头部 `Updated` 与 `Code tests` 补 `agent-tools-p0.test.js`、`eval-agent-p0.test.js`。
- [x] **SPDD 测试边界 / 用例 / 追溯**（工作区 `docs/spdd/`）
  - `3-测试边界/404home-deepseek-chat.md`：补工具层与评测脚本边界（不连真实上游、stub 隔离）。
  - `4-测试条例/404home-deepseek-chat-cases.md`：追加 `TC-AT01…AT06`（三工具、信封、截断、schema 同源）与 `TC-E01…`（指标公式、golden 校验、`--stub` 冒烟）；`Traceability` 表补对应行，旧 `TC-A01…A06` 的 `§2.11–2.15` 引用保持。
- [x] **`docs/spdd/1-资产规范/404home-tool-rag-mcp.md`**：补一句「MCP 工具 schema 与站内 Agent 共用 `shared/agent-tool-specs.json`」。
- [x] **SPDD ADR 新增**（`docs/spdd/2-adr决策/ADR-20261224-agent-tool-loop.md`，格式照 `ADR-20261021-hot-articles-home.md`：Status/Date/Related/Supersedes/Context/Decision/Consequences）
  - 决策：手写 function-calling loop，不引入 LangChain（零新依赖、每步可讲、复用已有检索链 `smartSearch`）；
  - `Supersedes`：局部放宽 `ADR-20261015-portfolio-freeze` 中「多模型/Agent」对**站内只读 Agent 工具闭环**的冻结；仍冻结 Multi-Agent / ChatBI / 联网研究员。
- [x] **计划文档同步修订**（`C:\Users\Administrator\WorkBuddy\2026-12-11-00-36-49\output\404Home-AI-Agent-改造计划.md`）：`AGENT_MAX_STEPS`→`CHAT_AGENT_MAX_STEPS`、`AGENT_ENABLED`→`CHAT_AGENT_TOOLS`、新端点→旧端点默认增强、`docs/spdd` 与 `docs/adr` 路径改为工作区 `AI_SPACE/docs/spdd/`（`1-资产规范` / `2-adr决策` / `3-测试边界` / `4-测试条例`）、步数默认 4 注记。

### 2.3 W6 验收

- [x] `npm --prefix server run eval:agent:stub` 离线出 `agent-eval-stub.json`，指标字段齐全。
- [x] 真 key（`server/.env` 现有 `DEEPSEEK_API_KEY`，模型 `deepseek-flash`）且**配置 `EMBEDDING_API_KEY`** 后跑 `npm --prefix server run eval:agent`：
  - [ ] `agent-eval-latest.json` 中 `mode:"real"`、`env.embedding:true`、`degradedCount` 明显小于 n；
  - [ ] 达到计划门槛：工具选择正确率 ≥ 90%、多步链式 ≥ 80%、最终命中@3 ≥ 80%、触发步数上限比例 < 10%、平均步数 2–3 步；
  - [x] 若未达标：先记录真实值调 prompt/golden，别改口径凑数。
- [x] 无 `EMBEDDING_API_KEY` 时不把跑出来的降级数字写进简历或文档数字区。

---

## 3. 执行顺序与估时

| 步骤 | 内容 | 估时 |
|---|---|---|
| 1 | W2：共享 specs + 三工具重写 + 信封/截断/计时 + 新旧测试 | 1 晚 |
| 2 | W1 两个小补丁（AGENT_STUB_PLAN、tool_choice） | 15 分钟 |
| 3 | W6：golden 15 条 + `eval-agent.js` + 指标单测 + `--stub` 冒烟 | 0.5 晚 |
| 4 | 文档：技术说明、ADR、测试条例、计划同步 | 0.5 晚 |
| 5 | 配 embedding key → 真 key 跑 `eval:agent` → 回填 `agent-eval-latest.json` 与文档数字 | 视 key 准备 |

---

## 4. 风险与回滚

| 风险 | 处理 |
|---|---|
| 参数名 `keyword`/`slug` → `query`/`idOrSlug` 破坏旧用例 | 同批改 `chat-agent-p0.test.js`；模型侧靠工具 description 引导，prompt 不用提参数字面量 |
| `search_tools` 改为 smartSearch 后每次检索多一层 embedding + 一次 rerank LLM 调用，单次问答延时变长 | trace 记录 `ms`；rerank 失败已有 RRF 降级；评测输出 `p95_latency_ms`；必要时 `RERANK_TOP_N=5` 保持 |
| 降级链让 eval 数字失真（无 embedding 时全是关键词兜底） | 输出 `env.embedding/rerank/degradedCount`；文档数字区只在 `embedding:true` 时回填 |
| stub 指标被误当真实数字 | `--stub` 写单独文件 `agent-eval-stub.json`，文件内 `mode:'stub'` |
| 全局兜底回退 | 环境变量 `CHAT_AGENT_TOOLS=0` 或请求体 `useTools:false` 立即回旧链路，不改表、不删旧代码 |

---

## 5. 本次不做（防止扩散）

- 不引入 LangChain / 多 agent 框架；后端保持 CJS；不迁 TS。
- 不开新端点 `/api/chat/agent/stream`；不改表结构（W5 再动 `chat_tool_calls`）。
- 不改前端 `Trial.vue` / `useTrialChat.js`（W5 做折叠轨迹与历史回放）。
- 不加埋点/监控（用户红线）；不做写操作工具；不碰 `/api/chat/completions` 以外路由。
- eval 产物里不得出现任何 API Key。

---

## 6. 完成后简历落点（等真实数字出来再写）

- 404Home 第三条：三工具同源（站内 function calling 与 Cursor MCP 共用同一份 schema + 同一检索链），`eval:agent` 15 条多步评测集，真实数字：工具选择 XX%、多步链路 XX%、命中@3 XX%、平均步数 X.X、平均成本 X 分/条。
- 技能行补：`function calling / tool loop / MCP 工具封装 / 工具选择评测`。
