# 站内内容检索（切片 + 标签 + FTS5）

## 一句话

404home 停用 embedding 向量链，改为 **发布即切片 + 打 tag + SQLite FTS5 中文二元组** 的论坛式检索；站内搜索、Agent skill（`search_articles` / `get_article`）、MCP 三处同源。默认无 LLM 精排，自动 tag 默认仅规则词表。

## 关键事实

- 生效：ADR-20261230（`docs/spdd/2-adr决策/ADR-20261230-content-search-fts-tag.md`）；实现待落地。
- 为什么不用 embedding：49 工具 + 70 文章的小体量，无 `EMBEDDING_API_KEY`、`tool_chunks=0`、`agent-eval-latest.json` 显示 `embedding=false / degraded=11`；维护双路召回不划算且口径不实。
- 表：`posts.tags`、`content_chunks`、`content_fts`（FTS5，unicode61，中文二元组空格分隔）、`tags`、`content_tags(source manual|auto)`。
- 同步入口唯一：`contentIndex.syncSource(type, id)`；调用点 posts 的 POST/PUT/publish/approve/restore/fork/delete、tools 的 POST/PUT/DELETE、ingest 落库后；仅 `published` 入索引。
- 切片：300–500 字、重叠 60、heading 路径、去 Markdown/HTML、单篇 ≤200 片、单片 ≤1000 字。
- 检索：`searchContent({q, tags?, types?, limit?})`；`bm25`（heading 权重高）+ tag 命中 +2 + 轻量时间衰减；FTS 异常/零命中回退 LIKE（`meta.mode='like'`、`degraded=true`）；查询必须转义。
- 兼容：`POST /api/smart-search` 保留（默认只搜 tools）；新增 `POST /api/search`；返回 `mode='fts'` 不再有 `hybrid/vector`。
- Agent：`shared/agent-tool-specs.json` 新增 `search_articles({query, tag?, limit?})`、`get_article({idOrSlug})`；`search_tools` 改走 `contentSearch`；信封仍是 `{ok}` / 4KB / `ms` / 永不 throw。
- 开关：`CONTENT_AUTOTAG_LLM=1` 才启用 LLM 抽 tag（失败静默）；`SEARCH_RERANK=deepseek` 才启用精排，默认 off。
- 回填：`npm run reindex:content`（幂等）。
- 评测：`eval:recall` 改为 FTS Recall@5；`eval:agent` 的 `env` 只留 `{mode, rerank, degradedCount}`；golden 增加文章用例。
- 口径红线：代码/README/About/文档/简历禁止再写「向量召回 / 双路召回 / RRF / 精排」。
- 清理清单：删 `server/services/embeddings.js`、`vectorRetrieve`、`EMBEDDING_*`、`tool_chunks.embedding_json`；旧 `reindex:tools` 改 `reindex:content`。

## 相关

- 规范：`1-资产规范/404home-content-search.md`
- 边界/条例：`3-测试边界/404home-content-search.md`、`4-测试条例/404home-content-search-cases.md`（TC-CS01~13）
- 画布：`canvases/20261230-content-search.md`
- 替代：`ADR-20261105-tool-rag-mcp.md` 的向量/RRF 条款；`ADR-20261224-agent-tool-loop.md` 的 `env.embedding` 口径
