# REASONS Canvas · 站内内容检索（切片 + 标签 + FTS5，停用 embedding）

- Date: 2026-12-30
- Status: active（契约已定，代码待实现）
- Related analysis: 无独立 analysis（决策见 ADR-20261230）
- Related ADR: `docs/spdd/2-adr决策/ADR-20261230-content-search-fts-tag.md`
- Code anchors: `404home/server/services/contentChunker.js`、`contentIndex.js`、`contentSearch.js`；`404home/server/routes/posts.js`、`tools.js`；`404home/shared/agent-tool-specs.json`

---

## R · Requirements（为什么、范围）

### Business goal

让文章和工具都可被站内搜索与 Agent 检索，零外部 key、零费用、可解释；清掉「向量双路召回」与实际不符的口径。

### In scope

- 文章切片 + 标签 + FTS5 全文索引；工具复用同一模型
- 发布/更新/归档/fork/删除/采集入库时同步索引
- 站内搜索 API、Agent skill（`search_articles` / `get_article`）、MCP 同源
- 回填脚本、评测口径改造、文档与简历口径清理

### Out of scope

- embedding / 向量库 / 默认 LLM 精排 / 多语言分词 / 写操作工具

### Acceptance criteria

- [ ] 新文章发布后同一请求返回即可按标题/正文/tag 搜到
- [ ] 删除/归档后搜不到；fork 独立可搜
- [ ] 手工 tag 不被自动 tag 覆盖
- [ ] FTS 注入类输入不 500
- [ ] `npm test` 全绿、`eval:agent` 口径无 `env.embedding`、全仓无 `EMBEDDING_` 引用

---

## E · Entities（领域对象）

| Entity | Fields / meaning | Persistence |
| --- | --- | --- |
| posts | + `tags` JSON 数组 | `posts` |
| content_chunks | `source_type, source_id, idx, heading, text` | `content_chunks` |
| content_fts | 切片 token 化文本（二元组） | FTS5 虚表 |
| tags | `id, name, slug` | `tags` |
| content_tags | `source_type, source_id, tag_id, source(manual\|auto)` | `content_tags` |

```mermaid
flowchart LR
  A[posts / tools 写路径] --> B[contentIndex.syncSource]
  B --> C[contentChunker]
  B --> D[规则 tag + 可选 LLM tag]
  C --> E[content_chunks]
  D --> F[content_tags]
  C --> G[content_fts]
  E --> H[contentSearch.searchContent]
  G --> H
  F --> H
  H --> I[/api/smart-search /api/search/]
  H --> J[Agent: search_articles / get_article]
  J --> K[MCP ListTools 同 specs]
```

---

## A · Approach（方案与取舍）

### Chosen approach

发布钩子统一 `syncSource` → 切片（300–500 字、重叠 60）→ 规则 tag → FTS5 二元组索引 → 检索 = bm25 + tag 加权 + 时间衰减，FTS 失败回退 LIKE。

### Alternatives considered

| Option | Pros | Cons | Decision |
| --- | --- | --- | --- |
| 继续 embedding 向量召回 | 语义泛化 | 需 key/费用/不可解释，现状 tool_chunks=0、eval 降级 | 否 |
| 纯 SQL LIKE | 最简单 | 无排序权重、无索引、数据一多就慢 | 否（仅兜底） |
| FTS5 二元组 + tag + 发布钩子 | 零依赖、可解释、增量 | 同义词靠 tag 词表 | **采用** |
| 引入 Ollama/本地 bge | 语义 + 离线 | 需常驻模型进程/内存/部署负担 | 否 |

---

## S · Structure（结构与依赖）

### Modules / files to touch

| Path | Change |
| --- | --- |
| `404home/server/db.js` | 迁移：`posts.tags`、`content_chunks`、`content_fts`、`tags`、`content_tags` |
| `404home/server/services/contentChunker.js` | 新增：文章/工具切片（纯函数） |
| `404home/server/services/contentIndex.js` | 新增：`syncSource` / `reindexAllContent` / 规则 tag |
| `404home/server/services/contentSearch.js` | 新增：FTS 检索 + LIKE 兜底 + 转义 |
| `404home/server/services/smartSearch.js` | 改：内部走 `contentSearch`；去除 embeddings |
| `404home/server/routes/posts.js`、`tools.js`、`ingest/run.js` | 加 `syncSource` 调用 |
| `404home/server/services/llm/tools.js`、`shared/agent-tool-specs.json` | 新增 `search_articles` / `get_article`，`search_tools` 改路 |
| `404home/server/scripts/reindex-content.js` | 新增回填脚本；`reindex:tools` 改 `reindex:content` |
| `404home/server/scripts/eval-recall-at-5.js`、`eval-agent.js` | 口径改造 |
| `404home/server/test/content-search-p0.test.js` | 新增 TC-CS 系列 |

### Dependencies / order

1. 迁移 + chunker + index（纯函数先绿）
2. 发布钩子 + 路由测试
3. contentSearch + `/api/smart-search` 兼容改
4. Agent skill + MCP
5. 清理 embedding 链路 + 评测 + 文档

---

## O · Operations（有序实现步骤）

### Op 1 · Schema 迁移
- **Files**: `404home/server/db.js`
- **Do**: 加 `posts.tags` 列（复用 ensureColumn）；建 `content_chunks`、`content_fts`、`tags`、`content_tags`。
- **Done when**: 新库/旧库启动都能建好表，`PRAGMA table_info(posts)` 含 `tags`。

### Op 2 · 切片与索引服务
- **Files**: `contentChunker.js`、`contentIndex.js`
- **Do**: 实现 TC-CS03/04/05 的切片与 tag 归一化、`syncSource` 幂等、`reindexAllContent`。
- **Done when**: 纯函数单测全绿。

### Op 3 · 发布钩子
- **Files**: `routes/posts.js`、`routes/tools.js`、`ingest/run.js`
- **Do**: 6+3 个写路径调 `syncSource`；取消发布/删除清索引。
- **Done when**: TC-CS01/02 通过。

### Op 4 · 检索
- **Files**: `contentSearch.js`、`smartSearch.js`、`routes/smartSearch.js`
- **Do**: FTS MATCH（转义）+ 权重排序 + LIKE 兜底 + `meta.mode/degraded`；新增 `POST /api/search`。
- **Done when**: TC-CS07~10 通过。

### Op 5 · Agent skill 与 MCP
- **Files**: `shared/agent-tool-specs.json`、`server/services/llm/tools.js`、`mcp-server/index.js`
- **Do**: 加 2 个工具，`search_tools` 走 `contentSearch`；保持 `{ok}`/4KB/ms。
- **Done when**: TC-CS12 通过。

### Op 6 · 清退 embedding 与评测口径
- **Files**: 删 `embeddings.js`；清 `vectorRetrieve`、`EMBEDDING_*`、`tool_chunks.embedding_json`；改 `eval-*.js`、`reindex-content.js`
- **Do**: 改脚本口径、补文章 golden（4–5 条）、重跑落盘。
- **Done when**: TC-CS11/13 通过，`agent-eval-latest.json` 无 `env.embedding`。

### Op 7 · 文档口径同步
- **Files**: `404home/README.md`、`src/views/About.vue`、`docs/智能检索-技术说明.md`、`docs/agent-tool-loop-技术说明.md`、`docs/learn/02-*.md`、简历模板
- **Do**: 删除向量/RRF/双路相关表述，改为 FTS5 + tag + 发布钩子 + skill。
- **Done when**: 全仓 grep 无虚假口径。

---

## N · Norms（怎么写）

- Stack conventions: Koa + better-sqlite3；服务函数纯逻辑可单测；SQL 全参数化。
- API / error style: 沿用 `{error, code}`；搜索永不 500 于空/无命中/特殊字符。
- UI / naming: `content*` 前缀；`source_type` 用单数 `post|tool`。
- Testing: 每条 TC-CS 至少一个断言；stub 模式可离线。

## S · Safeguards（不许做什么）

- Must not: 引入 embedding/向量库/新依赖；自动 tag 覆盖手工；把原始查询拼进 `MATCH`。
- Security: 查询转义、FTS 参数化、文章正文按纯文本入库（不执行 HTML）。
- Rollback / data: 迁移只增不删；`tool_chunks` 保留到 Op 6 再下线；`SEARCH_RERANK` 默认 off。
- Explicit errors / HTTP codes: 空查询 400 `INVALID_QUERY`；非法 `types` 忽略并回落默认；FTS 异常走 LIKE 200。

## Sync log

| Date | Drift | Action |
| --- | --- | --- |
| 2026-12-30 | 契约新建，代码未动 | 待 Op1 起实现 |
| 2026-12-30 | UX v1 设计稿已出（未改代码） | `404home/design/ux-content-search-v1.html`：统一 `/search`（类型 tab + 标签筛选 + snippet 高亮 + 4 状态）、首页 hero/文章详情/工具详情/列表页改造、文案对照与 P0/P1 改动清单；待确认 4 个默认项后落地 |
| 2026-12-30 | UX v2 定稿（未改代码） | `404home/design/ux-content-search-v2.html`：修 v1 与真实代码的 5 处偏差（导航按 AppHeader、首页补常用工具区块、SearchBar note 删除、分类 chips 仅无 q 保留、无 q 目录态）；定 5 条契约（`?tags=` AND + 逗号、chips 来源、SearchResultCard 新组件不复用 ToolCard、每类 20 条 + 查看更多、heading hash 定位跳转）；mock 全改 main.css 真实 token 支持暗色；9 条决策已定稿 |
