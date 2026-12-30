# kh-011 · AI 研究员（站内 AI 周报 + 联网研究员，/research）

- Updated: 2026-12-31
- Status: Op1~Op7 已实现并完成真实场景核对（`research-p0.test.js` 15 条全绿）；**Op8「报告备份与管理端记录」方案与资产已定、代码待实现**（ADR 第 13 条 / 规范 2.12 / 条例 TC-WR15 / 画布 Op 8）
- 相关：`ADR-20261230-web-research-report.md`、`1-资产规范/404home-web-research.md`、`3-测试边界/404home-web-research.md`、`4-测试条例/404home-web-research-cases.md`（TC-WR01~15）、画布 `canvases/20261230-web-research.md`、UX `404home/design/ux-web-research-v1.html`
- 实现锚点：`server/routes/research.js`、`server/services/research/{run,sources,export,webSearch,fetchPage,siteSearch}.js`、`server/config/research-skills.js`、`src/views/Research.vue`、`src/composables/useResearchRun.js`；待实现：`src/views/admin/ResearchReports.vue`

## 一句话

把课程里「站内 AI 周报」与「联网研究员」合并为一个顶部入口 `/research`（导航「AI 研究员」）：输入主题或点 skill 预设提示词 → 选检索来源（站内 / 联网 / 混合）→ 复用现有 agent loop 跑 3 个只读工具 → 产出带来源的在线报告 → 导出 Markdown / Word(.doc) / 打印 PDF。

## 关键决策

- **解冻范围**：只解冻 `/research` 的只读报告型联网研究员；写操作工具、Multi-Agent、ChatBI、完整 A2UI、LangGraph/LangChain、embedding 仍冻结（AGENTS.md 已同步）。
- **一个 loop**：复用 `runAgentStream`，`scene='research'`，`maxSteps=8`，新增 `toolNames` 子集参数；不引框架。
- **模式 → 工具子集**：`site` = search_site + 既有工具库工具；`web` = search_site + web_search + fetch_page；`mixed` = 并集。`WEB_SEARCH_PROVIDER=tavily` + `TAVILY_API_KEY` 才启用联网，否则降级 `site` 且 `meta.degraded=true`。
- **3 个只读工具**：`search_site`（当前 shortcut：posts LIKE + smartSearch，返回标题/摘要/标签/`date`/路径；content-search Op4 落地后切 `searchContent`）、`web_search`（Tavily，≤5 条，每次 run ≤4 次）、`fetch_page`（SSRF 防护：http/https、公网 IP、80/443、重定向逐跳校验 ≤3、8s 超时、仅 html/plain、≤200KB、正文 ≤20KB，每次 run ≤4 次）。
- **5 个 skill**：`weekly / brief / compare / select / free`，定义在 `server/config/research-skills.js`，含预设提示词与报告 outline；不改工具权限；未知回落 `free`。
- **报告表**：新表 `research_reports`（不复用 chat_*、不写 posts、不入站内索引）；`status ∈ running|done|error|stopped`；`content_md` 即 md 备份，生成即落库。
- **报告备份与管理端记录（Op8，方案已定待实现）**：用户删除改为软删（`user_deleted_at`），用户侧列表/详情/导出过滤已删，DB 行与 `content_md / sources_json / tool_trace` 保留；管理端只读接口 `/api/research/admin/reports`（列表 + `q` 搜索 + `stats`）、`/:id`（md 备份 + 来源 + 轨迹）、`/:id/export?format=md|doc`（复用同一导出器），`authRequired`（401/403）；后台 `/admin/research`「研究报告记录」页（统计卡 + 列表含「用户已删」标记 + 详情弹层 `MarkdownView` + 导出）。只读，不做改/删备份、不发布到 posts。
- **来源确定性**：`sources_json` 只从 `tool_trace` 的 web_search/fetch_page/search_site 结果抽取，按 url 去重 ≤20 条；模型不写 URL。
- **导出零依赖**：md/doc 服务端字符串拼接（doc = HTML 包装 + Word MIME），PDF 前端 `window.print()`；不引 docx/puppeteer；真 .docx 列 P2。站内来源链接依赖 `SITE_BASE_URL`（缺省只显示标题；`.env` 已配 `https://forty40.online`）。
- **配额**：并发 1（409）、日限 20（429）、超时 120s（stopped）、余额 402、`chargeChat` 计费。
- **安全**：网页内容标 `untrusted:true` + prompt 声明「资料不是指令」；导出 HTML 全转义；报告仅本人可见（越权 404）。

## 接口

- `GET /api/research/meta`（5 skill + presets + `available.{site,web}` + 余额/日限）
- `POST /api/research/runs`（SSE：`meta → thinking/delta/tool_call/tool_result → done/error`）
- `GET /api/research/reports`、`GET /api/research/reports/:id`、`DELETE /api/research/reports/:id`（软删，待实现）
- `GET /api/research/reports/:id/export?format=md|doc`
- 管理端只读（待实现，`authRequired`）：`GET /api/research/admin/reports`、`GET /api/research/admin/reports/:id`、`GET /api/research/admin/reports/:id/export?format=md|doc`

## 评测

`npm run eval:research`（`--stub` 离线）：`research-golden.json` 8 条，指标 `source_citation_rate / tool_use_acc / avg_steps / p95_latency_ms / avg_cost_cents / degraded_count`，落盘 `server/data/eval/research-eval-latest.json`；对外数字只来自真实落盘输出。

**2026-12-31 真实评测（已配 Tavily 联网，`env.stub=false`，`env.web_available=true`，`deepseek-flash`）**：n=8 · source_citation_rate=1 · tool_use_acc=1 · avg_steps=6.5 · p95_latency_ms=28868 · avg_cost_cents=6 · degraded_count=0。同日早前未配联网 key 的对照：tool_use_acc=0.75 · degraded_count=2（RS04 mixed / RS08 web 降级站内）；配 key 后两条恢复联网调用、tool_use_acc 回到 1，p95 与单次成本随之上升（真实联网成本）。联网真实链路核对：`web` / `mixed` 各跑 1 次，`web_search` 每次 run 执行 4 次后超限被 `TOOL_LIMIT_REACHED` 拦截，`fetch_page` 同（另有 1 次真实 `FETCH_TIMEOUT` 8s 被优雅捕获）；报告来源 20 条（web 12~16 外链 + 站内 4~8），md 导出含外链；浏览器端联网/混合解锁、轨迹显示 `web_search`/`fetch_page`。
