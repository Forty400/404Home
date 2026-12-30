# REASONS Canvas · AI 研究员（站内 AI 周报 + 联网研究员合并，/research）

- Date: 2026-12-30
- Status: implemented（2026-12-30 Op1~Op7 已落地）
- Related ADR: `docs/spdd/2-adr决策/ADR-20261230-web-research-report.md`
- Related spec: `docs/spdd/1-资产规范/404home-web-research.md`
- Related boundary: `docs/spdd/3-测试边界/404home-web-research.md`
- Related cases: `docs/spdd/4-测试条例/404home-web-research-cases.md`
- Related UX: `404home/design/ux-web-research-v1.html`
- Code anchors: `404home/server/services/research/`、`404home/server/routes/research.js`、`404home/server/config/research-skills.js`、`404home/src/views/Research.vue`、`404home/shared/agent-tool-specs.json`

---

## R · Requirements（为什么、范围）

### Business goal

把课程里的「站内 AI 周报」和「联网研究员」合并成一个对用户可见的产品入口：输入主题或点预设提示词 → 研究员按所选来源（站内 / 联网 / 混合）检索 → 产出带来源的在线报告 → 可导出 md / PDF / Word。同时补齐 404Home 的 Agent 展示面（DeepSeek 试用是对话，AI 研究员是深度报告）。

### In scope

- 顶部导航新增「AI 研究员」→ `/research`（排在「DeepSeek 试用」后）
- 5 个内置 skill（weekly / brief / compare / select / free）+ 每个 3–4 条预设提示词
- 3 种检索来源（site / web / mixed），无 key 自动降级 site
- 3 个只读工具：`search_site` / `web_search` / `fetch_page`（SSRF 防护、上限、超时）
- `research_reports` 表、`/api/research/*`（meta / runs SSE / reports CRUD / export）
- 在线报告页 + 来源区 + 折叠过程轨迹 + 导出 md / doc / 打印 PDF
- 配额（并发 1、日限 20、超时 120s、余额）、`chargeChat` 计费
- `eval:research` + golden 8 条 + 落盘

### Out of scope

- 写操作工具、Multi-Agent、LangGraph/LangChain、ChatBI、完整 A2UI
- 报告发布为站内文章 / 入站内索引（P2）
- 真 `.docx`、服务端 PDF 渲染、富媒体图表（P2）
- admin 修改/删除报告备份（管理端只读归档，见 Op 8）

### Acceptance criteria

- [ ] 登录用户选 `weekly` + `site` → 生成带 `## 摘要 / ## 关键动态` 的报告，来源区来自 `sources_json`
- [ ] 未配 `TAVILY_API_KEY` 时联网选项禁用；强行 `mode=web` 降级 site 且 `meta.degraded=true`
- [ ] `fetch_page` 对内网/非 http/重定向到内网全部拒绝且不发请求
- [ ] 报告可导出 `.md`、`.doc`（HTML 转义正确）、浏览器打印为 PDF
- [ ] 并发 409 / 日限 429 / 余额 402 / 超时 stopped 均有测试
- [ ] 用户删除报告后用户侧不可见，DB 保留 `content_md` 备份，管理员可在 `/admin/research` 列表 / 阅读 / 导出 md（Op 8，TC-WR15）
- [ ] `npm --prefix server test` 全绿；`npm run eval:research -- --stub` 落盘 6 指标
- [ ] `node scripts/sync-agent-rules.mjs --check` 通过（AGENTS.md 解冻已同步）

---

## E · Entities（领域对象）

| Entity | Fields / meaning | Persistence |
| --- | --- | --- |
| ResearchRun | 一次研究任务：`query, skill, mode, status, steps, cost_cents` | `research_reports` 行（创建即 running） |
| ResearchReport | 报告正文 + 来源：`content_md, sources_json, tool_trace` | 同上（`done/stopped/error` 终态） |
| Source | `{type:'web'|'site', title, url, snippet}`，来自 trace 抽取 | `sources_json` |
| Skill | `{id, name, desc, icon, presets[], systemHint, outline}` | `server/config/research-skills.js`（代码内常量） |
| SearchMode | `site | web | mixed` → 工具子集 | 请求参数 / 报告行 `mode` |
| WebSearchResult | `{title, url, snippet}` × ≤5 | 工具返回值（不进库，只进 trace/sources） |
| PageContent | `{url, title, text ≤20KB, bytes, truncated}` | 工具返回值 |

---

## A · Approach（方案与取舍）

### Chosen approach

- **复用 `runAgentStream`**：新增 `scene='research'` 的 system prompt + `toolNames` 子集参数 + `maxSteps=8`；不新建 loop、不引框架。
- **模式 → 工具子集**：`site` 只给站内工具，`web`/`mixed` 才给 `web_search`/`fetch_page`；`search_site` 走 `contentSearch.searchContent`（content-search 未落地时先走 `shortcut` 兜底）。
- **报告独立成表**：`research_reports` 不复用 `chat_sessions/chat_messages`，不写 `posts`。
- **来源后端抽取**：`sources` 只从 `tool_trace` 抽，正文/导出统一渲染 `sources_json`，模型不产出 URL。
- **导出零依赖**：md/doc 服务端字符串拼接（doc = HTML 包装 + Word MIME），PDF 前端 `window.print()`。
- **联网默认关闭**：`WEB_SEARCH_PROVIDER=tavily` + `TAVILY_API_KEY` 才启用；无 key 降级 site。
- **限流/配额在路由层**：并发（DB 查 running）、日限、超时 AbortController、`chargeChat`。

### Alternatives considered

| 方案 | 为什么不选 |
| --- | --- |
| 复用 `chat_sessions/chat_messages` + scene 列 | 语义是多轮对话 vs 单次任务产出报告；要加 status/title/sources 列与过滤，比新建表更绕；且会污染 chat 统计 |
| 周报单独脚本 + 定时写 `posts` | 与「合并成一个」冲突；写 posts 要走审核流与发布钩子，范围更大 |
| 引 LangGraph / LangChain 编排 | 现有手写 loop 已够（8 步、工具子集、末步收口）；引框架违背冻结边界与 Ponytail |
| 服务端 PDF（puppeteer）/ 真 docx（docx 包） | 新增依赖 + 部署体积；v1 用浏览器打印 + HTML 包装 `.doc` 覆盖 90% 需求，列为 follow-up |
| 无 key 时抓 DuckDuckGo HTML 做「免费联网」 | 脆弱、易被封、结果不稳定；不做 |
| 报告写进 `posts` 当公开内容 | 用户生成内容未经审核，且会污染站内检索与文章流；P2 再议 |

---

## S · Structure（结构与依赖）

### Modules / files to touch

- `404home/server/db.js`：`research_reports` + 索引
- `404home/server/config/research-skills.js`（新）：5 个 skill + presets + outline
- `404home/shared/agent-tool-specs.json`：加 `search_site` / `web_search` / `fetch_page`
- `404home/server/services/llm/tools.js`：3 个 handler + `getToolDefinitions(names)`
- `404home/server/services/llm/agent.js`：`toolNames` 子集参数
- `404home/server/services/llm/prompt.js`：`buildAgentSystemPrompt(useTools, scene)`
- `404home/server/services/research/webSearch.js` / `fetchPage.js` / `sources.js` / `export.js` / `run.js`（新）
- `404home/server/routes/research.js`（新）+ `server/app.js` 挂载
- `404home/src/views/Research.vue`（新）、`src/composables/useResearchRun.js`（新）、`src/api/index.js`、`src/router/index.js`、`src/components/AppHeader.vue`
- `404home/server/scripts/eval-research.js` + `server/data/eval/research-golden.json`（新）
- 文档：`AGENTS.md`（解冻）、`docs/learn/02-*.md`（P3/P4 标注）、`README.md` / `About.vue`（口径）、RAG kh-011

### Dependencies / order

- Op1 → Op2 → Op3 → Op4 → Op5 → Op6 → Op7（严格顺序）
- Op2 的 `search_site` 依赖 `content-search` Op4 的 `contentSearch.searchContent`；**若 content-search 尚未落地**，先写 `siteSearch.js` 薄封装：`posts` 走 LIKE（标题/摘要/正文）、`tools` 走 `smartSearch`，并留 `shortcut: 站内检索暂走 LIKE + smartSearch, content-search Op4 落地后切到 searchContent`
- Op5 依赖 Op4 的接口契约（meta / runs SSE / reports / export）
- 与 content-search 并行时不冲突（表、路由、页面均独立）

---

## O · Operations（有序实现步骤）

### Op 1 · Schema 迁移

- **Files**: `404home/server/db.js`
- **Do**: 建 `research_reports` 表与 `idx_research_reports_user`；`CREATE TABLE IF NOT EXISTS`，只增不改旧表。
- **Done when**: 新旧库启动均建表成功，二次启动幂等（TC-WR01）。

### Op 2 · 工具与 agent 扩展

- **Files**: `shared/agent-tool-specs.json`、`server/services/llm/tools.js`、`server/services/llm/agent.js`、`server/services/research/{webSearch,fetchPage}.js`
- **Do**: 加 3 个工具 spec + handler；`getToolDefinitions(names)`；`agent.js` 接受 `toolNames`；`fetch_page` 实现 SSRF/超时/大小/清洗；`web_search` 实现 Tavily 适配 + 未配置返回 `WEB_SEARCH_NOT_CONFIGURED`；每次 run 的工具次数上限（4+4）由 run 上下文计数。
- **Done when**: TC-WR02/03/04/05 通过；`search_site` 在 content-search 未落地时走 `siteSearch.js` shortcut。

### Op 3 · 研究编排与导出

- **Files**: `server/config/research-skills.js`、`server/services/research/{sources,export,run}.js`、`server/services/llm/prompt.js`
- **Do**: 5 skill 定义；`buildAgentSystemPrompt(useTools,'research')`；`runResearch` 编排（建行 → 选工具子集 → `runAgentStream` → 落库 → 抽 sources → 计费）；`extractSources`；`toMarkdown` / `toWordHtml`。
- **Done when**: TC-WR06/07/08/10/11 通过（纯函数 + stub loop）。

### Op 4 · 路由与 SSE

- **Files**: `server/routes/research.js`、`server/app.js`
- **Do**: `GET /meta`、`POST /runs`（SSE + 配额 + 并发 + 超时 + 断开处理）、`GET /reports`、`GET /reports/:id`、`DELETE /reports/:id`、`GET /reports/:id/export`。
- **Done when**: TC-WR09/12 通过；`npm --prefix server test` 全绿。

### Op 5 · 前端页面

- **Files**: `src/views/Research.vue`、`src/composables/useResearchRun.js`、`src/api/index.js`、`src/router/index.js`、`src/components/AppHeader.vue`
- **Do**: 按 `design/ux-web-research-v1.html` 实现：空态（skill tabs + 预设提示词 + 输入框 + 来源分段控件）、生成中（折叠轨迹 + 停止）、报告视图（正文 + 来源 + 导出 md/doc/打印 PDF + 重新研究）、历史报告侧栏、未登录 preview、移动端抽屉、打印样式。
- **Done when**: 手测主路径通过；导出三格式各成功一次。

### Op 6 · 评测

- **Files**: `server/scripts/eval-research.js`、`server/data/eval/research-golden.json`、`server/package.json`（`eval:research` 脚本）
- **Do**: 8 条 golden（stub 可跑）；指标 6 项；落盘 `research-eval-latest.json`。
- **Done when**: TC-WR13 通过；真实跑分（有 key 时）手动执行并记录。

### Op 7 · 文档口径与冻结边界

- **Files**: `AGENTS.md`、`docs/learn/02-*.md`、`404home/README.md`、`src/views/About.vue`、`docs/spdd/rag/knowledge/404home-web-research.md`（kh-011）、`rag/index.md`
- **Do**: AGENTS.md 第 0 节解冻联网研究员、第 2 节改口径、变更记录加一行；跑 `node scripts/sync-agent-rules.mjs` + `--check`；learn/02 P3/P4 标注合并；README/About 加「AI 研究员」只写机制；写 kh-011。
- **Done when**: `--check` 通过；全仓无「深度研究/全网调研」夸大词。

### Op 8 · 报告备份与管理端记录（2026-12-31 方案已定，代码待实现）

- **Files**: `server/db.js`（`user_deleted_at` 列 + `migrateResearchSchema`）、`server/routes/research.js`（用户侧过滤/软删 + `/admin/reports*`）、`src/api/index.js`（`adminResearchReports / adminResearchReport / adminResearchExport`）、`src/views/admin/ResearchReports.vue`（新）、`src/router/index.js`（`/admin/research`）、`src/layouts/AdminLayout.vue`（菜单「研究报告记录」）、`src/composables/useResearchRun.js`（删除确认文案说明保留备份）、`server/test/research-p0.test.js`（TC-WR15）
- **Do**: 用户 `DELETE` 改软删（写 `user_deleted_at`），用户侧列表/详情/导出过滤 `user_deleted_at IS NULL`；管理端只读接口列表（含用户已删 + `q` 搜索 + `stats`）/详情（md 备份 + 来源 + 轨迹）/导出（复用 `sendExport`）；后台页面统计卡 + 列表 + 详情弹层（`MarkdownView`）+ 导出 md/doc。
- **Done when**: TC-WR15 通过；`npm --prefix server test` 全绿；后台 `/admin/research` 手测列表/阅读/导出；`npm run build` 成功。

---

## Sync log

| Date | Drift | Action |
| --- | --- | --- |
| 2026-12-30 | 契约新建，代码未动 | 待 Op1 起实现；UX v1 见 `404home/design/ux-web-research-v1.html` |
| 2026-12-30 | Op1~Op7 已实现 | 建表 `research_reports`；3 个研究工具（`search_site`/`web_search`/`fetch_page`，`scope:'research'` 不进 chat/MCP）；`runAgentStream` 支持 `toolNames`/`toolContext`（web_search/fetch_page 每次 run ≤4）；`research-skills.js` 5 skill；`services/research/{sources,export,run,webSearch,fetchPage,siteSearch}.js`；`routes/research.js`（meta / runs SSE / reports / export）+ 配额并发超时；`Research.vue` + `useResearchRun.js` + 导航/路由/api + 打印样式；`eval-research.js` + 8 条 golden；`research-p0.test.js` 13 条全绿。`search_site` 暂走 shortcut（posts LIKE + smartSearch），content-search Op4 落地后切 `searchContent`。LLM 沿用 `DEEPSEEK_API_KEY`；联网需 `WEB_SEARCH_PROVIDER=tavily` + `TAVILY_API_KEY`，未配降级 site |
| 2026-12-31 | 真实场景核对通过 | 后端 22 项（真实 key + 真实内容库副本）：4 个 skill 真实跑通（weekly/brief/select/mixed 降级），导出 md/doc 链接、并发 409、停止保留部分内容、日限 429、余额 402、跨用户 404、扣费账本均过；真实评测 `eval:research` 落盘（stub=false，citation=1、tool=0.75、steps=5.5、p95=16747ms、cost=4.25c、degraded=2）。前端无头 Chrome 端到端 13 项通过（预览/输入/预设/流式/报告/轨迹/暗色/历史/移动端 390/深链刷新）。修正：`search_site` 返回 `date`（周报按日期判断时效）、`weekly` hint 补时效口径、`.env` 配 `SITE_BASE_URL`、`.env.example` 补研究/联网配置、`vue.config.js` 开 `historyApiFallback`（dev 深链刷新） |
| 2026-12-31 | 联网模式（Tavily）真实核对通过 | 本机 `.env` 配 `WEB_SEARCH_PROVIDER=tavily` + `TAVILY_API_KEY`（gitignore）后：`meta.available.web=true`；真实 `web`/`mixed` 各 1 次 run 全过（`mode=web/mixed`、`degraded=false`；`web_search` 4 次后 `TOOL_LIMIT_REACHED` 拦截、`fetch_page` 4 次上限 + 1 次真实 8s `FETCH_TIMEOUT` 优雅捕获；报告 20 来源含 12~16 外链；md 导出含外链）；新增 TC-WR14（webSearch mock：成功解析 / maxResults 夹取 / 丢弃无 url / 失败与超时映射），`research-p0.test.js` 14/14；真实 `eval:research` 复跑：`tool_use_acc` 0.75→1、`degraded_count` 2→0、`avg_steps` 6.5、`p95` 28868ms、`avg_cost_cents` 6（`env.web_available=true`）；浏览器 8/8（联网/混合解锁无锁、选中联网、真实 web run 报告标注「联网检索」、轨迹含 `web_search`/`fetch_page`、无 console/运行时错误） |
| 2026-12-31 | 报告备份与管理端记录：方案与资产已落，代码未实现 | 需求：用户自己保留报告的同时，中台与数据库保留一份 md 备份，管理员可阅读。已更新 ADR 第 13 条、规范 2.1/2.2/2.10/2.12、边界、条例 TC-WR15、画布 Op 8、kh-011、README、AGENTS.md 并同步各 Agent 入口；代码按用户要求暂不开发（本轮曾试写已回退） |
