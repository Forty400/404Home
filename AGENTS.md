# AGENTS.md — AI_SPACE / 404Home 工作区规则

> **唯一真源**（2026-12-30 起）。
> 所有 AI Agent（Cursor、Claude Code、Codex、Copilot、Windsurf、Cline、Roo Code、Gemini CLI、Kiro、Aider、WorkBuddy 等）一律遵守本文件。
> **改规则只改本文件**，然后运行 `node scripts/sync-agent-rules.mjs` 同步生成全部入口文件；`node scripts/sync-agent-rules.mjs --check` 只校验不改（CI/提交前用）。
> 与旧文档、旧 ADR、旧 mdc 冲突时，以本文件为准。

## 0. 工作区与边界

- 根目录 `E:/AAAproject/AI_SPACE`：SPDD 资产 `docs/spdd/`、课程资料 `小鹅通-飞书资料/`、学习方案 `docs/learn/`。代码在 `404home/`（独立子仓库）。
- 技术栈：Vue 3 + Vue Router（`404home/src/`）、Koa（`404home/server/`，API 前缀 `/api`）、SQLite（`server/db.js`，seed `server/seed.js`）、DeepSeek OpenAI 兼容层、MCP server（`404home/mcp-server/`）。
- 已冻结 / 不做：写操作工具、Multi-Agent、ChatBI、完整 A2UI 渲染器、LangGraph / LangChain、向量检索 / embedding、埋点监控、虚拟滚动、Canvas / WebGL。要加回必须新写 ADR 并得到用户明确同意。
- 已解冻（限定范围）：**联网研究员**按 `ADR-20261230-web-research-report` 解冻，仅限 `/research` 的只读报告场景（`search_site` / `web_search` / `fetch_page`，默认关闭外部搜索，步数 8，联网 4 搜索 + 4 抓取，来源只从 `tool_trace` 抽取）。范围外不得复用。

## 1. 检索架构（硬约束，既定决策，直接执行，无需再向用户确认）

- 站内检索 = **切片 + 标签 + SQLite FTS5（中文二元组 + unicode61）**；**不引入 embedding、向量库、外部检索服务**，不要求 `EMBEDDING_API_KEY`，不恢复 `embeddings.js / vectorRetrieve / EMBEDDING_* / tool_chunks.embedding_json`。
- 文章（`posts`）与工具（`tools`）共用 `content_chunks` + `content_fts` + `tags` + `content_tags`；新内容类型可检索也必须接这套，不再另起索引表。
- **发布即同步索引**：所有写路径只调 `contentIndex.syncSource(type, id)`（posts 的 POST/PUT/publish/approve/restore/fork/delete、tools 的 POST/PUT/DELETE、ingest 落库后）；禁止路由里手写切片 SQL。仅 `lifecycle='published'` 入索引，取消发布/归档/删除即清索引；`syncSource` 必须幂等。
- 切片：300–500 字、重叠约 60 字、带 `heading` 路径、剥离 Markdown/HTML、单篇 ≤200 片、单片 ≤1000 字。
- 标签：归一化（trim / 小写 / 去重 / ≤20 字）；**手工 tag 永远优先，自动 tag 不覆盖**；自动 tag 默认只走规则词表（`tools.tags` 并集 + `server/config/tag-aliases.json`），LLM 抽 tag 仅在 `CONTENT_AUTOTAG_LLM=1` 时异步启用且失败不阻断发布。
- 检索：`bm25`（heading 权重大于正文）+ tag 命中加权 + 轻量时间衰减；FTS 异常或零命中回退 `queryTokens` + LIKE，返回 `meta.mode='fts'|'like'`，只有 LIKE 兜底才 `degraded=true`；用户查询必须转义，禁止原始拼接进 `MATCH`，空/无命中/特殊字符不 500。默认关闭 LLM 精排（`SEARCH_RERANK=deepseek` 才开）。
- 回填脚本 `npm run reindex:content` 必须幂等；旧 `reindex:tools` 不再作为检索入口。

## 2. Agent / MCP 同源

- Agent 工具 schema 唯一来源 `shared/agent-tool-specs.json`；`search_tools` 走 `searchContent({types:['tool']})`，另有 `search_articles`、`get_article` 两个 skill；`mcp-server` 读同一份 specs，禁止手写第二份。
- 工具信封固定：成功 `{ok:true,...}`、失败 `{ok:false,error}`、`executeTool` 永不 throw、UTF-8 >4KB 截断、trace 记 `ms`；`CHAT_AGENT_MAX_STEPS=5`，末步 `tools + tool_choice:'none'`。
- 检索增强只做只读工具；不做写操作工具、Multi-Agent、ChatBI、完整 A2UI；联网研究员按 `ADR-20261230-web-research-report` 解冻，仅限 `/research` 场景（`search_site` / `web_search` / `fetch_page`，只读 + 默认关闭外部搜索）。

## 3. 文档与口径红线

- 代码、README、About、技术说明、简历、变更清单中**禁止出现「向量召回 / 双路召回 / RRF / embedding 精排」等与实现不符的表述**；已停用词：`embedding`、`vector`、`RRF` 作为检索卖点。
- 对外数字（Recall@5、命中@3、p95 等）只能来自 `npm run eval:recall` / `npm run eval:agent` 真实落盘输出；没有数字就只写机制，不编。
- 写「问题 → 方案 → 效果」时，方案要能链到 ADR + 规范 + 测试条例 + 代码文件。

## 4. SPDD 流程（非琐碎改动必做，顺序固定）

1. 先读 `docs/spdd/rag/index.md`，需要时 Read 对应 knowledge。
2. 有活跃画布按 `docs/spdd/canvases/*.md` 实现；没有则先写画布。
3. 有架构/产品取舍先写/改 `docs/spdd/2-adr决策/ADR-YYYYMMDD-*.md`。
4. 再更新 `docs/spdd/3-测试边界/` 与 `docs/spdd/4-测试条例/`。
5. 再更新 `docs/spdd/1-资产规范/`。
6. 最后按规范/画布改代码并补测试（TDD：先红 → 确认失败 → 绿 → 重构）。
7. 行为变化后同步 RAG 知识块与 `docs/spdd/rag/index.md`；实现与画布不一致先回写画布再改代码。
8. 依据：`ADR-20261230-content-search-fts-tag.md`、`1-资产规范/404home-content-search.md`、`3-测试边界/404home-content-search.md`、`4-测试条例/404home-content-search-cases.md`（TC-CS01~13）、画布 `canvases/20261230-content-search.md`。

与 Superpowers / Ponytail：

- 实现阶段读入仓 skill：`.cursor/skills/test-driven-development/SKILL.md`（红 → 确认失败 → 绿 → 重构）。
- 有活跃 SPDD 画布时**不要**启用 Superpowers `brainstorming` / `writing-plans`（设计只走 SPDD）。
- Ponytail 约束最少必要代码，**不覆盖** SPDD 资产更新序，也不砍校验 / 安全 / 条例要求的测试。

## 5. 工程风格（Ponytail，最少必要代码）

- 选第一个能完全工作的最小方案：不需要就不加；仓库已有就复用；标准库/已装依赖优先；**不为几行代码新增依赖**；没有抽象、包装、选项、配置、为以后准备的代码。
- 改 bug 前先 grep 该函数所有调用方，在共享代码里修根因一次。
- 新非平凡逻辑（分支、循环、解析器、钱/安全、新脚本或新应用）必须留一个小测试或 assert 自检；平凡改动不需要。
- 有已知限制的捷径写一行注释：`shortcut: <限制>, <何时升级>`。
- 永不削减：信任边界校验、防数据丢失的错误处理、安全、可访问性。
- 回复结尾用 1–2 行说明：跳过了什么 / 没检查什么，以及用户必须知道的风险。

## 6. 404Home 常规约定

- 工具 URL / 热门标志存 DB（admin CRUD），前端不写死工具列表。
- Dev：`npm run serve` + `npm run server`；Prod：Nginx → `dist` + pm2 `404home-api`。
- Secrets / SSH：只写 `404home/deploy.local.md`（gitignore）；**禁止自动改 SSH 密码**。
- UI：亮色 DeepSeek 邻域蓝白 + 暗色 slate；经 CSS 变量与 `html[data-theme]`；禁止紫霓虹 / 强 glow 模板。
- 检索 / 索引 / Agent 工具规则见本文件第 1、2 节，优先于旧文档里的向量 / RRF 表述。

## 7. 验收门禁

- `cd 404home && npm --prefix server test` 全绿；新增检索相关必带 `content-search-p0.test.js` 覆盖。
- `grep -r "EMBEDDING_" 404home/server 404home/src 404home/mcp-server` 无有效命中；`eval-agent` 输出无 `env.embedding`。
- 新文章发布后同一请求即可被 `/api/search` 或 `/api/smart-search` 搜到；删除/归档后搜不到。
- `node scripts/sync-agent-rules.mjs --check` 通过（各 Agent 入口与真源一致）。

## 8. 参考资产索引

- ADR：`docs/spdd/2-adr决策/ADR-20261230-content-search-fts-tag.md`（局部取代 ADR-20261105 向量条款、ADR-20261224 的 `env.embedding` 口径）
- 规范 / 边界 / 条例：`docs/spdd/1-资产规范/404home-content-search.md`、`docs/spdd/3-测试边界/404home-content-search.md`、`docs/spdd/4-测试条例/404home-content-search-cases.md`（TC-CS01~13）
- 画布：`docs/spdd/canvases/20261230-content-search.md`；知识块：`docs/spdd/rag/knowledge/404home-content-search.md`（kh-010）
- AI 研究员（站内周报 + 联网研究员，/research）：ADR `docs/spdd/2-adr决策/ADR-20261230-web-research-report.md`、规范 `1-资产规范/404home-web-research.md`、边界 `3-测试边界/404home-web-research.md`、条例 `4-测试条例/404home-web-research-cases.md`（TC-WR01~15）、画布 `canvases/20261230-web-research.md`、UX `404home/design/ux-web-research-v1.html`、知识块 kh-011
- 项目记忆：`.workbuddy/memory/MEMORY.md`；课程资料：`小鹅通-飞书资料/`

## 9. 变更记录

- 2026-12-30 初版：整合 `.cursor/rules/{404home-content-search,spdd-core,404home-conventions,ponytail}.mdc`，升级为全 Agent 唯一真源，由 `scripts/sync-agent-rules.mjs` 同步到各工具入口。
- 2026-12-30 二次修订：按 `ADR-20261230-web-research-report` 局部解冻「联网研究员」（仅 `/research` 只读报告场景），冻结清单与第 2 节口径同步。
- 2026-12-30 三次修订：AI 研究员 Op1~Op7 落地（`/api/research/*`、`/research` 页面、`research_reports`、3 个 `scope:'research'` 只读工具、`eval:research`）；LLM 沿用现有 `DEEPSEEK_API_KEY`（同一 `llm.chatStream` 与计费），联网需 `WEB_SEARCH_PROVIDER=tavily` + `TAVILY_API_KEY`，未配降级站内。
- 2026-12-31 四次修订：报告备份与管理端记录方案落资产（ADR 第 13 条 / 规范 2.12 / 条例 TC-WR15 / 画布 Op8）：用户删除改软删（`user_deleted_at`），数据库 `content_md` 保留 md 备份，管理端只读 `/api/research/admin/reports*` + 后台 `/admin/research`「研究报告记录」；**代码待实现**。
