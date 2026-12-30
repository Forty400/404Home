# 规范 · 站内内容检索（切片 + 标签 + FTS5）

- Status: active（规范先行，代码待落地）
- Related ADR: `docs/spdd/2-adr决策/ADR-20261230-content-search-fts-tag.md`
- Related boundary: `docs/spdd/3-测试边界/404home-content-search.md`
- Related cases: `docs/spdd/4-测试条例/404home-content-search-cases.md`
- Related canvas: `docs/spdd/canvases/20261230-content-search.md`
- Updated: 2026-12-30
- Supersedes: `1-资产规范/404home-tool-rag-mcp.md` §2 规则 1/2/3（向量部分）/6/7

## 1. Scope

覆盖站内**文章（posts）与工具（tools）**的切片、标签、全文索引、发布钩子同步、站内搜索 API 与 Agent/MCP 检索 skill。  
不含：embedding/向量库、Rerank 默认开启、多语言分词器、前端高亮像素细节、写操作类工具。

## 2. Rules

### 2.1 唯一同步入口

- 任何 `posts` / `tools` 写路径必须调用 `contentIndex.syncSource(type, id)`；禁止在路由内直接写 `content_chunks` / `content_fts` / `content_tags`。
- 必接调用点：`routes/posts.js` POST/PUT/publish/approve/restore/fork/delete；`routes/tools.js` POST/PUT/DELETE；`ingest/run.js` 落库后。
- 只有 `lifecycle='published'` 的文章入索引；其余生命周期（draft / pending_review / archived）与删除操作必须清空其 chunks / fts / content_tags。
- 同步步骤（切片 + 规则 tag + 写 FTS）在请求内完成；LLM 增强（抽 tag、可选精排）一律异步/可关，失败不得使接口非 2xx。

### 2.2 切片

- 文章：按 Markdown 标题层级 / 空行递归分段，目标 300–500 字、重叠约 60 字；剥离 Markdown 与 HTML 标记；每片带 `heading`（`H2 > H3` 路径，无标题则为空串）；`idx` 从 0 连续；单篇 ≤200 片；单片 >1000 字强制截断。
- 工具：按字段切 `name / summary / tags / scenario / card`，复用 `toolChunker` 语义。

### 2.3 标签

- 字段：`posts.tags` JSON 数组（`tools.tags` 既有）；归一化 = trim → 转小写 → 去重 → 丢弃空串与长度 >20 的项。
- 来源：`content_tags.source ∈ {manual, auto}`；**手工 tag 不可被自动 tag 删除或改写**。
- 自动规则默认只走词表：`tools.tags` 并集 + `server/config/tag-aliases.json`；LLM 抽 tag 仅 `CONTENT_AUTOTAG_LLM=1` 开启。

### 2.4 发布钩子

- `syncSource` 幂等：同一 source 重复调用结果一致（先按 `(source_type, source_id)` 清旧片/旧 fts/旧 auto tag，再写新）。
- 文章 publish/restore/publish 之后立即可被 `searchContent` 命中；fork 必须为新 id 建独立索引。

### 2.5 检索

- 索引：FTS5 虚表 `content_fts(chunk_id UNINDEXED, source_type UNINDEXED, source_id UNINDEXED, heading, text_tok, tokenize='unicode61')`；`text_tok` = 原文中文切二元组、英文/数字保留整词，以空格分隔。
- 排序：`bm25`（heading 权重高于正文）+ tag 命中加权（同一 tag +2）+ 轻量时间衰减；结果按 `(source_type, source_id)` 去重取最高分片。
- 兜底：FTS 抛错或零命中 → `queryTokens` + LIKE 打分（复用 `toolRetrieve` 现有实现）；返回 `meta.mode`（`fts`|`like`）、`meta.degraded`（仅 LIKE 兜底为 true）、`meta.notice`。
- 安全：所有用户查询先转义为 FTS 安全短语/词元再进 `MATCH`；禁止字符串拼接原始查询。
- 接口：`POST /api/smart-search` 保留（默认 `types=['tool']`，结构向后兼容）；新增 `POST /api/search` 支持 `{ q, tags?, types?, limit? }`，`limit` 默认 10、上限 30。

### 2.6 回填

- `npm run reindex:content` → `server/scripts/reindex-content.js`；幂等、可重复执行；stdout 输出 `posts/tools/chunks` 计数。

### 2.7 Agent / MCP skill

- `shared/agent-tool-specs.json` 唯一 schema 来源：新增 `search_articles({query, tag?, limit?})`、`get_article({idOrSlug})`；`search_tools` 内部走 `searchContent({types:['tool']})`。
- 信封不变：成功 `{ok:true,...}`、失败 `{ok:false,error}`、`executeTool` 永不 throw、UTF-8 > 4KB 截断、trace 记 `ms`；步数上限 5、末步 `tool_choice:'none'`。
- MCP `ListTools` 的 `inputSchema` 取 `spec.parameters`，禁止手写第二份。

### 2.8 口径与证据

- 代码、README、About、`docs/` 与简历中禁止出现「向量召回 / 双路召回 / RRF / embedding / 精排默认」等与实现不符的表述。
- 评测口径：`eval:recall` = FTS 版 Recall@5；`eval:agent` 的 `env` 只含 `{mode, rerank, degradedCount}`。
- 对外数字只能来自真实 `eval:*` 输出落盘文件；机制与取舍写进 ADR。

## 3. Examples

**Good**

- 在 admin 写完文章点发布 → 同步切片 → 站内搜索标题词第 1 条就是它，并带命中片段。
- 用户搜 `"别名" OR *` 不报错，返回空列表。
- Agent 问「有没有 MCP 的教程」→ `search_articles` 返回 3 篇，带标题 + tag + 摘要。

**Bad**

- 新开一个路由自己 `INSERT INTO tool_chunks`。
- 用 `embedding` 做兜底召回，或在 README 写「双路召回 + RRF」。
- 自动 tag 重算把管理员手填的 tag 覆盖掉。

## 4. Enforcement

- Review：对照本规范 + ADR-20261230 + 测试条例 `TC-CS01~13`。
- 变更流程：改检索/发布/工具前先读 `docs/spdd/rag/index.md`，按 SPDD 顺序先改 ADR/边界/条例再改代码。
- 门禁：`npm test` 全绿、`npm run reindex:content` 幂等、无 `EMBEDDING_` 残留。
