# ADR-20261230 · 站内内容检索改走「切片 + 标签 + FTS5」，停用 embedding 向量链

- Status: accepted
- Date: 2026-12-30
- Deciders: user + AI
- Related: `ADR-20261105-tool-rag-mcp.md`（工具 RAG + MCP）、`ADR-20261224-agent-tool-loop.md`（Agent 工具闭环）、`ADR-20261125-article-ingest-review.md`（文章采集审稿）
- Supersedes: （局部）`ADR-20261105-tool-rag-mcp.md` 中「向量化 / 双路召回 / RRF / 默认精排」条款；`ADR-20261224-agent-tool-loop.md` 第 5 条中 `env.embedding` 口径
- Superseded by:

## Context

- 404home 现有检索（`smartSearch`）依赖 `EMBEDDING_API_KEY` 做向量召回，但线上与本地长期没有该 key，`tool_chunks=0`，`agent-eval-latest.json` 显示 `embedding=false、degraded=11/15`。评测、简历、README 里的「双路召回 + RRF + 精排」口径与真实运行不符，属于红线风险。
- 内容规模很小（工具 49 条、文章 70 篇），且都是短文本；为一个无 key、要花钱、结果不可解释的外部 embedding 服务维护双路召回不划算。
- 文章（`posts`）目前没有 tags 列、没有切片、没有全文索引，站内搜索只搜 `tools`；课程实战（知识库客服、A2UI）和 Agent 都要能检索文章。
- 参考常见论坛做法：**发帖即切片 + 打 tag + 建全文索引**，检索靠全文索引 + 标签 + 热度/时间，AI 只在检索之上做一层工具（skill）增强，而不是把检索外包给向量库。

## Decision

1. **停用 embedding 向量链**：不引入任何 embedding provider、不自建向量库、不保留 `EMBEDDING_API_KEY / EMBEDDING_BASE_URL / EMBEDDING_MODEL / EMBEDDING_STUB`、`embeddings.js`、`vectorRetrieve`、`tool_chunks.embedding_json`。`server/.env` 与线上 env 不再要求该变量。默认不再走 LLM 精排（保留可选开关，见第 7 条）。
2. **内容切片统一模型**：新增 `content_chunks(id, source_type, source_id, idx, heading, text, updated_at)`，`source_type ∈ {post, tool}`，唯一键 `(source_type, source_id, idx)`；`tools` 与 `posts` 共用同一套切片与索引表，不再为工具单独维护 `tool_chunks`（迁移后下线）。
3. **文章标签体系**：`posts` 增 `tags TEXT NOT NULL DEFAULT '[]'`；新增 `tags(id, name UNIQUE, slug)` 与 `content_tags(source_type, source_id, tag_id, source 'manual'|'auto')`。标签归一化：trim、转小写、去重、长度 ≤ 20。**手工 tag 永远优先，自动 tag 不得覆盖手工 tag。**
4. **发布/变更即同步索引（发布钩子）**：所有写入路径统一调用 `contentIndex.syncSource(type, id)`，禁止在路由里散写切片 SQL。调用点：`routes/posts.js`（POST / PUT / publish / approve / restore / fork / delete）、`routes/tools.js`（POST / PUT / DELETE）、`ingest/run.js` 落库后。仅 `lifecycle='published'` 的文章进入索引；草稿、待审、归档、删除时清掉其 chunks 与索引行。同步切片与规则打 tag 在请求内完成；任何自动增强（LLM 抽 tag、可选精排）失败不得阻断发布。
5. **切片规则**：按 Markdown 标题层级 / 空行分段切，目标 300–500 字、相邻片重叠约 60 字；剥离 Markdown/HTML；每片记录所属 heading 路径（`H2 > H3`）供前端锚点；单篇上限 200 片、单片 ≤ 1000 字。工具按字段切片（name / summary / tags / scenario / card），沿用 `toolChunker` 语义。
6. **检索（论坛式）**：SQLite **FTS5** 虚表 `content_fts`（`unicode61`，入库前把中文切成空格分隔的二元组、英文数字保留整词；标题/标签权重高于正文，`bm25` 排序），叠加 tag 命中加权与轻量时间衰减；**FTS 不可用或零命中时回退 LIKE 打分**（复用 `toolRetrieve.queryTokens` 二元切词），返回 `meta.mode='fts'|'like'`，只有走 LIKE 兜底才 `degraded=true`。查询词必须转义，防 FTS 语法注入。
   - 同一实现对外提供 `searchContent({ q, tags?, types?, limit? })`，返回 `{ items:[{ type,id,title,snippet,heading,tags,score }], meta }`。
   - `/api/smart-search` 路由保留以兼容首页/搜索页，内部改为 `searchContent`（默认 `types=['tool']`），响应结构向后兼容；新增 `/api/search` 同时覆盖文章与工具（实现时接入）。
7. **精排与 LLM 边界**：默认关闭 LLM 精排（`SEARCH_RERANK` 默认 `off`；设为 `deepseek` 时才在候选 ≤20 上调 `toolRerank`）。**自动 tag 默认只走规则词表**（词表来源于既有 `tools.tags` + `server/config/tag-aliases.json` 别名映射）；LLM 抽 tag 由 `CONTENT_AUTOTAG_LLM=1` 显式开启，异步补充、失败静默，不参与发布结果。
8. **AI skill 同源**：`shared/agent-tool-specs.json` 新增 `search_articles({ query, tag?, limit? })` 与 `get_article({ idOrSlug })`；`search_tools` 内部改调同一 `searchContent`（`types=['tool']`）；`server/services/llm/tools.js` 实现，`mcp-server/index.js` 读同一份 specs。工具信封保持 `{ok}` / 4KB 截断 / `ms` / 永不 throw；末步 `tool_choice:'none'`、`CHAT_AGENT_MAX_STEPS=5` 不变。
9. **评测与口径**：`eval:recall` 改为 FTS 口径的 Recall@5；`eval:agent` 的 `env` 改为 `{ mode:'fts'|'like', rerank:bool, degradedCount }`，删除 `env.embedding`；`agent-golden.json` 增加 4–5 条文章检索/按 tag 找文章/文章事实问答用例（总 19–20 条）。**任何「向量召回 / RRF / 双路召回」字样从 README、About、技术说明、简历模板、变更清单中删除**；简历改为「FTS5 全文索引 + 标签体系 + 发布时增量切片 + Agent 检索 skill」，数字只能来自真实 `eval:*` 输出。
10. **文档与资产**：`docs/智能检索-技术说明.md`、`docs/agent-tool-loop-技术说明.md` 同步改写；`docs/learn/02-课程实战接入404Home方案.md` 的「先补 EMBEDDING_API_KEY」前置作废。

## Consequences

**Positive**

- 零外部 key、零检索费用、离线可跑；结果可解释（命中哪个 chunk、哪个 tag、bm25 分），面试可逐层讲。
- 文章与工具共用一套切片 + 索引 + 检索 + 标签，站内搜索、Agent skill、MCP 三处同源，口径统一。
- 与课程 09 第 4 篇（Tools / MCP / RAG 原理）和论坛检索工程经验对齐，不依赖「调个 embedding 接口」。

**Negative / Trade-offs**

- 失去语义召回：「画图 → AI 绘画」这类同义词只能靠 tag 别名表兜底，**tag 质量即检索质量**；同义词覆盖不足时召回下降。
- 存量数据要迁移（`tool_chunks` → `content_chunks`，70 篇文章回填切片），需一次性 `npm run reindex:content` 且保持幂等。
- 发布钩子增加写路径复杂度（但同步切片为毫秒级，LLM 增强全部异步/可关）。
- 已有文档、README、About、评测脚本和简历口径需成批改正，工作量真实存在。

**Risks / Mitigations**

- 中文分词差 → 二元组 + bm25 权重 + 别名表；FTS 语法注入 → 查询词转义 + 单测。
- 发布钩子漏调用 → 把 `syncSource` 设成唯一入口 + 路由级测试（TC-CS01/02）+ 回填脚本兜底。
- 自动 tag 污染 → 规则词表同步、LLM 默认关、手工 tag 不可覆盖、`source` 字段区分来源。

## Follow-ups

- [ ] 建表迁移（`db.js` + `ensureColumn`）：`posts.tags`、`content_chunks`、`content_fts`、`tags`、`content_tags`
- [ ] 新增 `server/services/contentChunker.js`、`contentIndex.js`（`syncSource` / `reindexAllContent`）、`contentSearch.js`
- [ ] 发布钩子接入 `routes/posts.js`、`routes/tools.js`、`ingest/run.js`
- [ ] 删除 embedding 链路（`embeddings.js`、`vectorRetrieve`、`EMBEDDING_*`、`tool_chunks.embedding_json`、旧 `reindex:tools` 改 `reindex:content`）
- [ ] `shared/agent-tool-specs.json` 加 `search_articles` / `get_article`；`search_tools` 改走 FTS；MCP 同源
- [ ] 改 `eval-recall-at-5.js`、`eval-agent.js` 口径，补文章用例，重跑落盘真实数字
- [ ] 改写 `README.md`、`src/views/About.vue`、`docs/智能检索-技术说明.md`、`docs/agent-tool-loop-技术说明.md`、`docs/learn/02-*.md`
- [ ] 实现验收：`npm test` 全绿 + `npm run reindex:content` + `npm run eval:agent` + 线上手测搜索/发布即搜到
