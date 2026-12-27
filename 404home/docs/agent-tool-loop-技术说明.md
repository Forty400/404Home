# 404Home · 站内 Agent 工具闭环技术说明

> 对应 ADR：[ADR-20261224-agent-tool-loop.md](../../docs/spdd/2-adr决策/ADR-20261224-agent-tool-loop.md)
> 规范：`docs/spdd/1-资产规范/404home-deepseek-chat.md` §2.11 / §2.12 / §2.26–§2.28
> 测试条例：`docs/spdd/4-测试条例/404home-deepseek-chat-cases.md` TC-A01…A06、TC-AT01…AT06、TC-E01…E04
> 范围：`/trial` 对话内的只读 function-calling loop（工具调用 → 回填 → 终稿）+ 轨迹 UI + 评测脚本。不新开端点、不改表结构、不引入 LangChain。

---

## 1. 一句话

`/trial` 的 SSE 端点默认增强为**手写 function-calling loop**：模型可按需连续调用 3 个只读工具（`search_tools` / `get_tool_detail` / `list_tools_by_tag`），工具 schema 与 MCP 共用同一份 `shared/agent-tool-specs.json`，检索走站内同一条 `smartSearch`，末步用 `tool_choice:'none'` 强制收口；全程 SSE 推进，前端折叠展示「Agent 轨迹」。

---

## 2. 流程图

```text
POST /api/chat/completions/stream  { sessionId?, message, provider?, useTools? }
        │
        ├─ preflight：消息校验 → provider 解析 → 用户/余额校验 → Key 配置校验
        │              （失败直接 JSON 错误码，不进 SSE）
        ├─ 落 user 消息 + 建/取 session
        └─ writeSse(meta{sessionId})
                │
                ▼
        ┌────────────── runAgentStream ──────────────┐
        │  messages = [system(buildAgentSystemPrompt), ...history, user]  │
        │  for step = 1..maxSteps(=5, cap 8):         │
        │    isLast = step === maxSteps               │
        │    streamRound(tools, toolChoice = isLast ? 'none' : 'auto')   │
        │      ├─ thinking/delta → 透传 SSE           │
        │      └─ tool_calls?                         │
        │           ├─ 否 → 结束循环（终稿）           │
        │           ├─ 是且 isLast → 不执行，truncated=true │
        │           └─ 是 → writeSse(tool_call{step,calls})          │
        │                   for each call:                           │
        │                     await executeTool → {ok,...} 永不 throw │
        │                   writeSse(tool_result{step,results[{...,ms}]}) │
        │                   convo.push({role:'tool', content: toToolContent(out)}) │
        │                   trace.push({id,name,arguments,result,step,ms})      │
        └──────────────────────┬──────────────────────┘
                               ▼
        usage 累加 → cost_cents（分） → 落 assistant 消息（content/reasoning/tool_trace/thinking_ms/tokens/cost）
        → chargeChat（wallet_ledger，reason=chat，一次） → writeSse(done{message,steps,tool_trace,charged_cents,user})
        异常 → writeSse(error{error,code})；客户端 Abort → 不写尾帧、不计费负值
```

落库字段：`chat_messages.tool_trace`（JSON 数组）、`tools` 由 trace 名去重导出、`thinking_ms`、`prompt_tokens` / `completion_tokens` / `cost_cents`。`GET /api/chat/sessions/:id/messages` 原样回传 `tool_trace`，前端刷新后可回放轨迹。

---

## 3. SSE 事件表（`/api/chat/completions/stream`，实际载荷）

| `type` | 载荷字段 | 说明 |
| --- | --- | --- |
| `meta` | `sessionId` | 流开始，前端绑定会话 |
| `thinking` | `content` | 推理增量（若上游给 reasoning） |
| `delta` | `content` | 回答文本增量（终稿分片或中间文本） |
| `tool_call` | `step, calls:[{id, name, arguments}]` | 模型发起工具调用，`arguments` 为已解析对象（解析失败时为 `{}`，由 tool_result 回 `ok:false`） |
| `tool_result` | `step, results:[{id, name, arguments, result, ms}]` | 工具执行完成；`result` 统一信封 `{ok:true,...}` / `{ok:false,error}`；`ms` 为执行耗时 |
| `done` | `message:{id, role, content, reasoning, tools[], tool_trace[], thinking_ms, prompt_tokens, completion_tokens, cost_cents}, steps, tool_trace, charged_cents, user` | 终态；`message` 与历史接口形状一致；`charged_cents` 为本次实际扣分 |
| `error` | `error, code` | 上游失败 / 无内容等（`DEEPSEEK_UPSTREAM` 等） |

`tool_call` / `tool_result` 的 `step` 从 1 起；前端按此组装轨迹条目（`id / step / name / args / status / ms / count / error`）。历史回放以 `done.message.tool_trace` 为准。

---

## 4. 工具层（schema 单一来源）

单一来源：仓库根 `shared/agent-tool-specs.json`（`[{name, description, parameters}]`）。

| 工具 | 入参（JSON Schema 摘要） | 行为 | 返回（信封内） |
| --- | --- | --- | --- |
| `search_tools` | `query: string`（必填）、`limit?: int 1–8`（默认 5） | `await smartSearch({ q: query, rerank: true })` 同源检索，取前 `limit` | `{ok, count, degraded, notice?, tools:[{id,slug,name,summary≤120,tags,reason,url}]}` |
| `get_tool_detail` | `idOrSlug: string`（必填） | 纯数字 → `tools.id`，否则 `tools.slug`，仅 `enabled=1` | `{ok, id, name, slug, summary, url, tags, pricing, scenario, category, is_hot}`；未找到 `{ok:false, error}` |
| `list_tools_by_tag` | `tag: string`（必填） | LIKE 粗筛 `enabled=1` → `parseTool` 后 `tags.some(t => t.toLowerCase().includes(tag.toLowerCase()))`，≤10 条 | `{ok, count, tools:[{id,slug,name,summary,tags}]}` |

同源位置：

- 站内：`server/services/llm/tools.js` 读 `shared/agent-tool-specs.json` 生成 `TOOL_DEFINITIONS`（`{type:'function', function: spec}`）。
- MCP：`mcp-server/index.js` 的 `ListTools` 读同一文件，`inputSchema: spec.parameters`；`CallTool` 仍走本地 HTTP 转发到 `/api/tools/...`，不重复实现业务。
- 断言：`server/test/agent-tools-p0.test.js` TC-AT01 深等两份定义，并正则校验 MCP 引用。

统一约束：

- `executeTool` 为 `async` 且**永不 throw**：非法 JSON → `{ok:false, error:'工具参数不是合法 JSON', code:'BAD_ARGS'}`；未知工具 → `{ok:false, error:'未知工具: …', code:'UNKNOWN_TOOL'}`；抛错 → `{ok:false, error:'工具执行失败: …', code:'TOOL_ERROR'}`。
- `toToolContent(output)`：`JSON.stringify` 后 UTF-8 字节数 ≤ `AGENT_TOOL_MAX_BYTES`（默认 4096，下限 512）原样回填；超限返回 `{ok, truncated:true, preview(≤1200 字, 按字符边界裁剪), originalBytes}`。
- `AGENT_STUB_PLAN`：测试/评测专用脚本化上游（JSON 数组或 JSON 文件路径；元素为 `{tool_calls:[{name,arguments}]}` 或 `{content}`；按步消耗，耗尽重复末步）。**禁止用于生产**。

---

## 5. 步数、收口与降级链

| 场景 | 行为 |
| --- | --- |
| 默认步数 | `CHAT_AGENT_MAX_STEPS` 默认 5，硬上限 `MAX_STEPS_CAP=8` |
| 末步收口 | 第 `maxSteps` 步仍带 `tools`，`tool_choice:'none'` 强制文本终稿；若模型仍返回 `tool_calls`：不执行、`truncated:true` |
| 关闭 Agent | `CHAT_AGENT_TOOLS=0` 或请求体 `useTools:false`：不传 `tools` / `tool_choice`，回旧单轮链路 |
| 检索降级 | 无 `EMBEDDING_API_KEY`（且非 `EMBEDDING_STUB`）→ `smartSearch` 走 `keywordFallback`（`degraded:true, mode:'keyword'`）；`tool_chunks` 为空同样退化 |
| 精排降级 | `SMART_SEARCH_RERANK=0`、rerank 未配置或调用失败 → 保留 RRF 融合结果 |
| 工具失败 | 回填 `{ok:false,error}` 给模型，loop 继续，最终照常出稿与计费 |
| 客户端中断 | AbortController → 断开上游、不写尾帧；不产生负余额 |

**计费口径**：多步 usage（prompt/completion token）在 loop 内**累加**，结束时一次折分（`USD_CNY_RATE × BILLING_MARKUP`），一次 `chargeChat` 写 `wallet_ledger`（`reason=chat`）；余额不足不抛给 SSE，`charged_cents=0` + 用户余额状态照常返回。

---

## 6. 前端 Agent 轨迹（`/trial`）

- 工具：`src/utils/agentTrace.js`——`normalizeTraceStep / normalizeHistorySteps / argsText / resultText / stepsLabel / stepIndexLabel`；单测 `src/utils/agentTrace.spec.js`。
- 状态机（`src/composables/useTrialChat.js`）：
  - 接收 `tool_call` → 追加 `{status:'running'}` 条目；若用户未手动固定（`stepsPinned=false`）则自动展开（`stepsOpen=true`）。
  - 接收 `tool_result` → 按 `id` 或同名 running 条目回填 `status/ms/count/error`（`result.ok===false` 标 `err`）。
  - `done` / 流结束 → `finishSteps()`：未固定则自动收起，残留 running 置 `ok`；`done.message.tool_trace` 非空时**以服务端 trace 覆盖**（刷新/回放一致）。
  - 点击标题 `toggleSteps()` → 置 `stepsPinned=true` 并切换展开。
- 展示：标题 `Agent 轨迹 · 调用中（已 N 步）` / `Agent 轨迹 · N 步`；每条含序号（①②…）、工具名、参数摘要（`argsText` 截 42 字）、结果摘要（`N 条 · ms` / `失败：error` / `调用中…` / `完成`）。旧 `tools` 小标签在存在轨迹时隐藏，避免重复。

---

## 7. 评测（`eval:agent`）

| 命令 | 作用 |
| --- | --- |
| `npm run eval:agent:stub`（根或 `server/`） | 离线脚本回放 `AGENT_STUB_PLAN`，设临时 `DB_PATH` + `EMBEDDING_STUB=1` + 关 rerank，只验脚本与公式 → `server/data/eval/agent-eval-stub.json` |
| `npm run eval:agent` | 真实上游（`server/.env` 的 DeepSeek），逐条计时/计费 → `server/data/eval/agent-eval-latest.json` |
| `npm run eval:agent -- --limit 5` | 先跑前 N 条控成本（`--limit` 透传） |

评测集 `server/data/eval/agent-golden.json`（15 条）：单步检索 5（S1–S5）、检索→详情 4（D1–D4）、按标签列 2（T1–T2）、不应调工具 2（N1–N2）、模糊描述 2（V1–V2）。字段：`id, query, category, expectTools[], expectFirstTool, minSteps, mustIncludeSlugs[], mustNotCallTools, detailRef?, tag?`。

指标口径（`server/scripts/eval-agent.js` 导出的 `computeMetrics`，单测 `server/test/eval-agent-p0.test.js`）：

| 指标 | 口径 |
| --- | --- |
| `tool_selection_acc` | `expectTools` 子集：实际调用工具集合 ⊇ `expectTools`；`mustNotCallTools` 子集：0 次调用即正确 |
| `multi_step_rate` | `minSteps ≥ 2` 子集内：实际步数 ≥ `minSteps` 且 `expectTools` 全出现 |
| `final_hit_at_3` | `mustIncludeSlugs` 非空：最后一次 `search_tools` 返回 top-3 slug 命中，或最终文本含对应工具名/slug |
| `avg_steps` | 平均步数（1 步算 1） |
| `p95_latency_ms` | 延迟升序取 `ceil(0.95n)-1` 位 |
| `avg_cost_cents` | 平均每条成本（分，保留 2 位） |
| `step_limit_rate` | 实际步数 ≥ `CHAT_AGENT_MAX_STEPS` 的比例 |
| `error_rate` | 用例 `error` 非空比例 |

输出带 `env:{embedding, rerank, degradedCount}`（`rerank` 为 true 表示精排链路可用，`degradedCount` 为 `<n` 才算走通完整双路）。**口径纪律：`env.embedding=false` 的数字只作「关键词降级基线」，不得以「双路召回 / RRF 精排」口径对外引用。**

### 7.1 真实运行记录（2026-12-27，关键词降级基线 —— 非简历数字）

来源：`server/data/eval/agent-eval-latest.json`（`mode:"real"`, `model:"deepseek-flash"`, `maxSteps:5`）

| 项 | 值 |
| --- | --- |
| env | `embedding:false`、`rerank:false`、`degradedCount:11`（15 条中 11 条命中 `keywordFallback`） |
| n | 15 |
| tool_selection_acc | 1（15/15） |
| multi_step_rate | 1（4/4） |
| final_hit_at_3 | 1（11/11） |
| avg_steps | 2.8 |
| p95_latency_ms | 5205 |
| avg_cost_cents | 1.4 |
| step_limit_rate | 0.0667（1/15，V2 模糊描述跑到第 5 步被 `tool_choice:'none'` 收口） |
| error_rate | 0 |

> 说明：此项数字为**无 `EMBEDDING_API_KEY` 的关键词降级口径**（仓库 `server/.env` 无该键、`tool_chunks=0`），只证明 loop / 工具 / 计费 / 评测链路跑通，不写入简历「双路召回」主张。

### 7.2 待回填：双路召回口径（需 `EMBEDDING_API_KEY`）

- [ ] 配置 `server/.env`：`EMBEDDING_API_KEY=<硅基流动等 key>`（`EMBEDDING_BASE_URL/MODEL` 默认 `https://api.siliconflow.cn/v1` / `BAAI/bge-m3`）
- [ ] `npm run reindex:tools` 使 `tool_chunks` 非空
- [ ] `npm run eval:agent` → 确认 `env.embedding:true`、`env.rerank:true`、`degradedCount` 明显小于 15
- [ ] 门槛对照：`tool_selection_acc ≥ 0.9`、`multi_step_rate ≥ 0.8`、`final_hit@3 ≥ 0.8`、`step_limit_rate < 0.1`、`avg_steps 2–3`
- [ ] 达标后把本节数字回填到简历与 `AGENT 评测` 段落；未达标先调 prompt/golden，不改口径

### 7.3 stub 基线（2026-12-27，离线冒烟）

`agent-eval-stub.json`：`mode:"stub"`，`tool_selection_acc 1`、`multi_step_rate 1`、`final_hit_at_3 0.8182`、`avg_steps 2.13`、`p95_latency_ms 34`、`avg_cost_cents 0`、`step_limit_rate 0`、`error_rate 0`、`hit 11/…`——**仅验证脚本可跑、字段齐全，不是评测结论**（stub 向量为确定性 128 维假向量，与真实检索召回不同）。

---

## 8. 文件索引

| 文件 | 角色 |
| --- | --- |
| `shared/agent-tool-specs.json` | 工具 schema 单一来源 |
| `server/services/llm/tools.js` | `TOOL_SPECS/TOOL_DEFINITIONS/parseArgs/executeTool/toToolContent` |
| `server/services/llm/agent.js` | `runAgentChat / runAgentStream / toolsEnabled / maxStepsOf` |
| `server/services/llm/openaiCompat.js` | `buildBody(tools, toolChoice)`、`AGENT_STUB_PLAN` |
| `server/services/llm/prompt.js` | `buildAgentSystemPrompt(useTools)`（路由与评测共用） |
| `server/routes/chat.js` | preflight、SSE 转发、落库、计费 |
| `mcp-server/index.js` | `ListTools` 读同一份 specs |
| `src/utils/agentTrace.js` + `.spec.js` | 轨迹归一化/文案纯函数 |
| `src/composables/useTrialChat.js` | SSE → 轨迹状态、`toggleSteps/stepsLabel` |
| `src/views/Trial.vue` | 折叠轨迹 DOM 与样式 |
| `server/data/eval/agent-golden.json` | 15 条评测集 |
| `server/scripts/eval-agent.js` | 评测执行 + `computeMetrics` |
| `server/data/eval/agent-eval-latest.json` / `agent-eval-stub.json` | 真实 / stub 输出 |
| `server/test/agent-tools-p0.test.js` `chat-agent-p0.test.js` `eval-agent-p0.test.js` `src/utils/agentTrace.spec.js` | 自动化证据 |

---

## 9. 非目标 / 已知边界

- 不引 LangChain / LangGraph，不做 Multi-Agent、Supervisor、ChatBI、联网研究员、A2UI、写操作工具、埋点监控。
- 不新开端点 `/api/chat/agent/stream`；不新增 `chat_tool_calls` 表（轨迹存 `chat_messages.tool_trace`）。
- 工具结果 4KB 截断为「预览 + 原始字节数」，模型看不到截断后的全文；需要完整字段时应走 `get_tool_detail`。
- 关键词降级模式下召回依赖字面重合，模糊描述类用例可能多步重试（见 V2 触发步数上限）。
