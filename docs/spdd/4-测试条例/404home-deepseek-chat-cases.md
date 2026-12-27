# 测试条例 · DeepSeek 对话与计费

- Status: active
- Related ADR: `docs/spdd/2-adr决策/ADR-20261015-portfolio-freeze.md`；`docs/spdd/2-adr决策/ADR-20261109-trial-sse-llm-adapter.md`
- Related boundary: `docs/spdd/3-测试边界/404home-deepseek-chat.md`
- Related canvas: `docs/spdd/canvases/20261109-trial-sse-llm-adapter.md`
- Code tests: `404home/server/test/chat-billing-p0.test.js`；`404home/server/test/chat-stream-p0.test.js`；`404home/server/test/chat-agent-p0.test.js`；`404home/server/test/chat-reasoning-p0.test.js`；`404home/server/test/chat-abort-p0.test.js`；`404home/server/test/chat-history-p0.test.js`；`404home/src/utils/markdownRender.spec.js`
- Updated: 2026-12-24（TC-A01…A06 / TC-R01…R05 已自动化；TC-12 中断补自动化 TC-S07；新增 TC-H01…H03：历史持久化 + Markdown/公式渲染）

## Cases

### TC-01 · 有 Key 时聊天扣费并记 ledger

- Priority: P0
- **Given**: user JWT；余额 > 0；`DEEPSEEK_STUB=1`（或真实 Key）
- **When**: `POST /api/chat/completions`
- **Then**: 返回 assistant；余额下降；ledger 有 reason `chat`
- **Notes**: CI 必须用 Stub

### TC-02 · 余额不足拒绝

- Priority: P0
- **Given**: 余额为 0
- **When**: 发起 completions
- **Then**: 失败，code `INSUFFICIENT_BALANCE`；不产生负余额
- **Notes**:

### TC-03 · 未配置 Key

- Priority: P0
- **Given**: 服务端无 DeepSeek Key 且未开 Stub
- **When**: 发起 completions（余额 > 0）
- **Then**: code `DEEPSEEK_NOT_CONFIGURED`
- **Notes**:

### TC-04 · 会话列表与历史

- Priority: P1
- **Given**: 用户已有会话与消息
- **When**: `GET /api/chat/sessions` 与 `.../messages`
- **Then**: 返回对应用户数据；Trial 侧栏可展示/删除
- **Notes**: UI 已实现；作品集窗口自动化延后（原 P0 降为 P1 自动化优先级）

### TC-05 · 前端不直连 DeepSeek

- Priority: P0
- **Given**: Trial 发消息
- **When**: 观察浏览器网络
- **Then**: 仅请求本站 `/api/chat/*`，无 `api.deepseek.com`
- **Notes**: **手测**（作品集演示）；无自动化

### TC-06 · 未登录不能聊天

- Priority: P0
- **Given**: 无 user token
- **When**: POST completions
- **Then**: 401
- **Notes**:

### TC-07 · SSE 流式主路径扣费

- Priority: P0
- **Given**: user JWT；余额 > 0；`DEEPSEEK_STUB=1`
- **When**: `POST /api/chat/completions/stream`
- **Then**: 收到 ≥1 帧 `delta` 与最终 `done`；余额下降；ledger reason `chat`；`done` 含 message.id 与 cost_cents
- **Notes**: 自动化 `chat-stream-p0` TC-S01；契约见 ADR-20261109

### TC-08 · 流式开流前余额不足

- Priority: P0
- **Given**: 余额为 0
- **When**: POST stream
- **Then**: `402` + `INSUFFICIENT_BALANCE`；不产生负余额
- **Notes**: `chat-stream-p0` TC-S02

### TC-09 · 流式未配置 Key

- Priority: P0
- **Given**: 无 Key 且未 Stub
- **When**: POST stream（余额 > 0）
- **Then**: `503` + `DEEPSEEK_NOT_CONFIGURED`（或兼容 `LLM_NOT_CONFIGURED`）
- **Notes**: `chat-stream-p0` TC-S03

### TC-10 · 流式未登录

- Priority: P0
- **Given**: 无 user token
- **When**: POST stream
- **Then**: 401
- **Notes**: `chat-stream-p0` TC-S04

### TC-11 · 非流式 completions 回归

- Priority: P0
- **Given**: 与 TC-01 相同
- **When**: 仍调用 `POST /api/chat/completions`
- **Then**: 行为与升级前一致（扣费 + ledger）
- **Notes**: `chat-stream-p0` TC-S05 或继续 `chat-billing-p0`

### TC-12 · 客户端 abort 不负余额

- Priority: P1
- **Given**: 流式进行中 abort（浏览器点「停止生成」/ 关闭标签页）
- **When**: 连接中断
- **Then**: 上游 fetch 被取消；`chat_messages` 只保留 user 消息（不写 assistant）；余额不变、无 chat ledger；`balance_cents >= 0`
- **Notes**: 自动化 `chat-abort-p0` TC-S07（`res` `close` → `ac.abort()`；dev 代理经 `vue.config.js` `onProxyReq` 传导断开）；语义见 ADR-20261109

## Cases（Agent / Function calling，2026-12-24）

自动化位于 `server/test/chat-agent-p0.test.js`，用本地 mock OpenAI 兼容上游，不依赖真实模型。

### TC-A01 · 非流式 agent loop 执行工具并累加用量扣费

- Priority: P0
- **Given**: mock 首轮返回 `tool_calls(search_tools, {"keyword":"DeepSeek"})`，次轮返回最终回答
- **When**: `POST /api/chat/completions`
- **Then**: `steps=2`；`tool_trace[0].name=search_tools` 且命中种子工具 `deepseek`；二次请求含 `role:"tool"` 与 `tool_call_id`；token 为两轮之和；单次扣费 + ledger `chat`
- **Notes**: verify 请求体带 `tools` 定义

### TC-A02 · 工具失败以 `{error}` 回传，loop 继续

- Priority: P0
- **Given**: mock 调用 `get_tool_detail` 不存在的 slug
- **When**: POST completions
- **Then**: 二次请求 tool 消息含「未找到」；最终仍返回回答，200
- **Notes**:

### TC-A03 · 流式 agent loop：tool_call / tool_result 事件 + 分片 tool_calls 拼接

- Priority: P0
- **Given**: mock 流式把 `delta.tool_calls` 拆成多帧（id/name/arguments 分片），次轮流式输出正文与 usage
- **When**: `POST /api/chat/completions/stream`
- **Then**: 事件顺序含 `meta` → `tool_call` → `tool_result` → `delta`… → `done`；delta 拼接等于正文；`done` 带 `steps=2`、`tool_trace`、聚合 usage（120/40）与扣费
- **Notes**: 校验原始 mock 请求带 `stream:true`、`tools`

### TC-A04 · 非法工具参数不崩溃

- Priority: P1
- **Given**: mock 首轮 `arguments: "{oops"`
- **When**: POST completions
- **Then**: tool 消息含「不是合法 JSON」；loop 正常收尾 200
- **Notes**:

### TC-A05 · 步数上限保护

- Priority: P0
- **Given**: `CHAT_AGENT_MAX_STEPS=2`；mock 在 `tool_choice !== 'none'` 时每轮都返回 tool_calls
- **When**: POST completions
- **Then**: 共 2 次上游请求；第 1 次 `tools` + `tool_choice:'auto'`，第 2 次**仍带 `tools`** 且 `tool_choice:'none'`；`steps=2`、`tool_trace.length=1`；usage 聚合（不执行末步 tool_calls）
- **Notes**: 2026-12-28 起由「不带 tools 收尾」改为 `tool_choice:'none'` 强制终稿

### TC-A06 · 关闭工具的两种方式

- Priority: P1
- **Given**: 请求体 `useTools:false` 或 env `CHAT_AGENT_TOOLS=0`
- **When**: POST completions
- **Then**: 上游请求体无 `tools`；`tool_trace=[]`、`steps=1`
- **Notes**:

## Cases（Thinking / 思考链，2026-12-24）

自动化位于 `server/test/chat-reasoning-p0.test.js`，本地 mock OpenAI 兼容上游，覆盖 DeepSeek `reasoning_content` 与 Ollama `reasoning` 两种字段名。

### TC-R01 · 非流式思考与正文分离并落库

- Priority: P0
- **Given**: mock 返回 `message.reasoning_content="…"` 与 `content="…"`
- **When**: `POST /api/chat/completions`，再 `GET /api/chat/sessions/:id/messages`
- **Then**: `message.reasoning` 等于思考原文、`message.content` 不含思考；历史接口返回同 `reasoning`
- **Notes**: 旧库需 `migrateChatSchema` 自动补列

### TC-R02 · 流式先 `thinking` 后 `delta`，`done` 带完整思考

- Priority: P0
- **Given**: mock 流式依次返回 `delta.reasoning_content` 分片、`delta.content` 分片、usage
- **When**: `POST /api/chat/completions/stream`
- **Then**: 事件顺序 `meta → thinking → delta → done`；`thinking` 拼接等于 `done.message.reasoning`；历史落库一致
- **Notes**:

### TC-R03 · Agent loop 多轮回传 `reasoning_content`

- Priority: P0
- **Given**: mock 首轮思考 + `tool_calls`，次轮思考 + 正文
- **When**: 流式（带工具）
- **Then**: 第二次上游请求的 assistant(tool_calls) 带 `reasoning_content`；`done.message.reasoning` 两轮以 `\n\n` 连接；流式 `thinking` 拼接与之逐字符一致；usage 累加
- **Notes**: DeepSeek V4 带 tools 缺该字段会 400

### TC-R04 · 兼容 Ollama `reasoning` 字段

- Priority: P1
- **Given**: mock 非流式/流式均使用 `reasoning`（无 `_content`）
- **When**: 非流式 + 流式各一次
- **Then**: `message.reasoning` 与 `thinking` 事件均正常；正文不受影响
- **Notes**: 本地 qwen3:8b 实测走此字段

### TC-R05 · 思考控制参数按需透传

- Priority: P2
- **Given**: 默认无 env；随后设 `DEEPSEEK_THINKING=disabled`、`DEEPSEEK_REASONING_EFFORT=low`
- **When**: POST completions
- **Then**: 默认请求体无 `thinking`/`reasoning_effort`；设置后分别为 `{type:'disabled'}` 与 `low`
- **Notes**: Ollama 不识别时不传

### TC-H01 · 流式回答落库 tool_trace 与 thinking_ms

- Priority: P1
- **Given**: mock 上游流式先 thinking 后 tool_call（search_tools）→ 再 thinking + 正文
- **When**: POST `/api/chat/completions/stream`，随后 GET `/api/chat/sessions/:id/messages`
- **Then**: `done.message.tools === ['search_tools']`、`thinking_ms >= 1`；历史最后一条含 `tools`、`tool_trace` 数组（含 query 参数）、`thinking_ms >= 1`、完整 `reasoning`
- **Notes**: 保证刷新后「已调用工具…」「已深度思考（用时 x 秒）」与 Agent 轨迹仍在；见 `chat-history-p0.test.js`

### TC-H02 · 非流式同样落库工具名

- Priority: P2
- **Given**: mock 上游非流式带 tool_calls → 最终回答
- **When**: POST `/api/chat/completions` 后 GET messages
- **Then**: `message.tools` 与历史 `tools` 均含 `search_tools`；`thinking_ms` 为 0；`reasoning` 多轮以空行连接

### TC-H03 · Markdown + KaTeX 安全渲染

- Priority: P1
- **Given**: assistant 正文含标题、粗体、列表、表格、代码块、`$...$`、`\(...\)`、`$$...$$`、`\[...\]` 与 XSS payload
- **When**: `renderMarkdown(content)`
- **Then**: 输出含 `<h2>`、`<ol>`、`<table>`、`<pre>` 与 `class="katex"` / `katex-display`；代码块内不替换；`<script` 与 `onerror` 被移除；链接带 `target="_blank"` 与 `rel="noopener noreferrer"`；空串返回 `''`

## Cases（Agent 工具层 · 2026-12-28）

自动化位于 `server/test/agent-tools-p0.test.js`（临时 SQLite + seed，无网络）；无 embedding key 时 `smartSearch` 走 `keywordFallback`，结果确定。

### TC-AT01 · schema 单一来源（站内与 MCP 同源）

- Priority: P0
- **Given**: `shared/agent-tool-specs.json`（3 工具）
- **When**: 加载 `server/services/llm/tools.js` 与检查 `mcp-server/index.js` 源码
- **Then**: `TOOL_SPECS` 深等 JSON；`TOOL_DEFINITIONS === specs.map(s=>({type:'function',function:s}))`；`TOOL_NAMES` 为 3 个；MCP 引用 `agent-tool-specs.json` 且 `inputSchema: spec.parameters`
- **Notes**:

### TC-AT02 · `search_tools` 走同源检索并尊重 limit

- Priority: P0
- **Given**: 临时库 seed；`EMBEDDING_API_KEY` 未配置
- **When**: `executeTool('search_tools', {query:'DeepSeek', limit:3})`
- **Then**: `{ok:true}`；`tools` ≤3 且含 `deepseek`；`degraded:true`、`mode:'keyword'`；`count===tools.length`；`reason` 存在；`summary` ≤120 字
- **Notes**: 有 embedding key 时同一入口走双路 + RRF + 精排

### TC-AT03 · `get_tool_detail` 支持 id 与 slug

- Priority: P0
- **Given**: seed 后工具 `deepseek`（含数字 id）
- **When**: 分别以 slug 与 `String(id)` 调用；再以不存在 slug 调用
- **Then**: 前两者 `{ok:true}` 且 `slug==='deepseek'`；不存在返回 `{ok:false,error:/未找到/}`
- **Notes**:

### TC-AT04 · `list_tools_by_tag` 忽略大小写、最多 10 条

- Priority: P0
- **Given**: seed
- **When**: `tag:'ppt'`；再查不存在标签
- **Then**: `ok:true`、含 `aippt`、每条 tags 命中 `ppt`；不存在标签返回 `count:0, tools:[]`
- **Notes**:

### TC-AT05 · 未知工具 / 缺参 / 非法 JSON 永不抛

- Priority: P0
- **Given**: —
- **When**: `drop_database`、各工具缺参、`'{oops'`
- **Then**: 均返回 `{ok:false,error}`（分别匹配 未知工具 / 参数名 / 不是合法 JSON）
- **Notes**:

### TC-AT06 · `toToolContent` 4KB 截断

- Priority: P1
- **Given**: 小结果与超大结果（>4KB）各一份
- **When**: `toToolContent(...)`
- **Then**: 小结果原样 JSON；大结果 UTF-8 ≤4096 字节，解析后 `truncated:true`、`preview` 存在、`ok` 保留（失败结果亦 true 保 `ok:false`）
- **Notes**: 中文多字节不截断半个字符

## Cases（Agent 评测 · 2026-12-28）

自动化位于 `server/test/eval-agent-p0.test.js`；真 key 跑数走 `npm --prefix server run eval:agent`。

### TC-E01 · golden 集完整性与分布

- Priority: P0
- **Given**: `server/data/eval/agent-golden.json`
- **When**: 读取并校验
- **Then**: 15 条、id 唯一；分类数量 5/4/2/2/2；`expectTools` 仅取三工具名；`mustIncludeSlugs` 均存在于 seed 库；`mustNotCallTools` 时 `expectTools=[]`
- **Notes**:

### TC-E02 · `computeMetrics` 公式

- Priority: P0
- **Given**: 4 条伪造 case（含缺失工具、仅子串命中、无工具、步数上限 + 错误）
- **When**: `computeMetrics(cases, goldenSubset, {maxSteps:5, slugNames})`
- **Then**: `tool_selection_acc=0.75`、`multi_step_rate=0`、`final_hit_at_3≈0.6667`、`avg_steps=2.5`、`p95_latency_ms=500`、`avg_cost_cents=2`、`step_limit_rate=0.25`、`error_rate=0.25`
- **Notes**:

### TC-E03 · 多步判定要求全部期望工具

- Priority: P1
- **Given**: `expectTools:[search_tools,get_tool_detail]`、`minSteps:2`
- **When**: trace 含两工具且 `steps=3`
- **Then**: `multi_step_rate=1`、`tool_selection_acc=1`
- **Notes**:

### TC-E04 · `buildStubPlan` 与 golden 期望一致

- Priority: P1
- **Given**: D2 / T1 / N1
- **When**: `buildStubPlan`
- **Then**: D2 依次 `search_tools→get_tool_detail→content`；T1 先 `list_tools_by_tag`；N1 仅 content 无工具
- **Notes**: `--stub` 只验链路与指标公式，不代表真实质量

## Traceability

| Case | Code test | Boundary / Spec |
| --- | --- | --- |
| TC-01 | `chat-billing-p0` TC-01 | deepseek-chat §2 |
| TC-02 | `chat-billing-p0` TC-02 | deepseek-chat §2 |
| TC-03 | `chat-billing-p0` TC-03 | deepseek-chat §2 |
| TC-04 | （延后） | deepseek-chat §2.4 |
| TC-05 | 手测 | deepseek-chat §2.1 |
| TC-06 | `chat-billing-p0` TC-06 | auth / architecture |
| TC-07 | `chat-stream-p0` TC-S01 | ADR-20261109 |
| TC-08 | `chat-stream-p0` TC-S02 | ADR-20261109 |
| TC-09 | `chat-stream-p0` TC-S03 | ADR-20261109 |
| TC-10 | `chat-stream-p0` TC-S04 | ADR-20261109 |
| TC-11 | `chat-billing-p0` / TC-S05 | ADR-20261109 |
| TC-12 | `chat-abort-p0` TC-S07 | deepseek-chat §2.21 |
| TC-A01 | `chat-agent-p0` TC-A01 | deepseek-chat §2.11–2.15 |
| TC-A02 | `chat-agent-p0` TC-A02 | deepseek-chat §2.11 |
| TC-A03 | `chat-agent-p0` TC-A03 | deepseek-chat §2.13 |
| TC-A04 | `chat-agent-p0` TC-A04 | deepseek-chat §2.11 |
| TC-A05 | `chat-agent-p0` TC-A05 | deepseek-chat §2.12 |
| TC-A06 | `chat-agent-p0` TC-A06 | deepseek-chat §2.11 |
| TC-R01 | `chat-reasoning-p0` TC-R01 | deepseek-chat §2.16 / §2.19 |
| TC-R02 | `chat-reasoning-p0` TC-R02 | deepseek-chat §2.17 |
| TC-R03 | `chat-reasoning-p0` TC-R03 | deepseek-chat §2.18 |
| TC-R04 | `chat-reasoning-p0` TC-R04 | deepseek-chat §2.16 |
| TC-R05 | `chat-reasoning-p0` TC-R05 | deepseek-chat §2.20 |
| TC-H01 | `chat-history-p0` TC-H01 | deepseek-chat §2.23 |
| TC-H02 | `chat-history-p0` TC-H02 | deepseek-chat §2.23 |
| TC-H03 | `markdownRender.spec.js` TC-H03 | deepseek-chat §2.24 |
| TC-AT01 | `agent-tools-p0` TC-AT01 | deepseek-chat §2.11 / §2.26 |
| TC-AT02 | `agent-tools-p0` TC-AT02 | deepseek-chat §2.11 / §2.26 |
| TC-AT03 | `agent-tools-p0` TC-AT03 | deepseek-chat §2.11 |
| TC-AT04 | `agent-tools-p0` TC-AT04 | deepseek-chat §2.11 |
| TC-AT05 | `agent-tools-p0` TC-AT05 | deepseek-chat §2.11 |
| TC-AT06 | `agent-tools-p0` TC-AT06 | deepseek-chat §2.11 |
| TC-E01 | `eval-agent-p0` TC-E01 | deepseek-chat §2.27 |
| TC-E02 | `eval-agent-p0` TC-E02 | deepseek-chat §2.27 |
| TC-E03 | `eval-agent-p0` TC-E03 | deepseek-chat §2.27 |
| TC-E04 | `eval-agent-p0` TC-E04 | deepseek-chat §2.27 |
