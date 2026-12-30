# 测试边界 · 站内内容检索（切片 + 标签 + FTS5）

- Status: active
- Related ADR: `docs/spdd/2-adr决策/ADR-20261230-content-search-fts-tag.md`
- Related 条例: `docs/spdd/4-测试条例/404home-content-search-cases.md`
- Related canvas: `docs/spdd/canvases/20261230-content-search.md`
- Related spec: `docs/spdd/1-资产规范/404home-content-search.md`
- Updated: 2026-12-30

## 1. System under test

- `404home/server/services/contentChunker.js`（文章切片、工具字段切片）
- `404home/server/services/contentIndex.js`（`syncSource` / `reindexAllContent` / 规则打 tag）
- `404home/server/services/contentSearch.js`（FTS5 + tag 加权 + 时间衰减 + LIKE 兜底）
- `404home/server/routes/posts.js`、`routes/tools.js`、`ingest/run.js`（发布钩子调用点）
- `404home/server/scripts/reindex-content.js`（回填脚本，对应 `npm run reindex:content`）
- `404home/shared/agent-tool-specs.json` + `server/services/llm/tools.js` + `mcp-server/index.js`（`search_articles` / `get_article` 同源）
- `404home/server/scripts/eval-recall-at-5.js`、`eval-agent.js`（口径改造，可冒烟运行）

## 2. In scope

- 文章发布（`lifecycle=published`）后同步产生 chunks，且发布请求返回即已可搜
- 更新 / 取消发布 / 归档 / fork / 删除 / 工具增改删 对 chunks 与索引的同步
- 切片规则：目标 300–500 字、重叠约 60 字、heading 路径继承、Markdown/HTML 清理、上限 200 片与单片 1000 字
- 标签：归一化（trim/lower/去重/≤20）、手工 tag 不被自动覆盖、`source=manual|auto`、规则词表命中
- 自动 tag 失败不阻断发布（LLM 开关开启时用 stub 模拟失败）
- FTS5 检索：中文二元组命中、`bm25` 权重（标题/标签 > 正文）、tag 过滤、返回 snippet/heading/tags
- LIKE 兜底：FTS 异常或零命中时可回退，`meta.mode='like'`、`degraded=true`、200 不 500
- FTS 查询注入（引号、`*`、`OR`、`NEAR`、括号）被转义不抛错
- Agent skill：`search_articles` / `get_article` schema 来自 shared specs、内部走同一 `searchContent`；MCP `ListTools` 含新工具
- 回填脚本幂等（连跑两次 chunks 数一致）
- embedding 残留检查：`smartSearch` 路径不再 require `embeddings`，不再读 `EMBEDDING_*`

## 3. Out of scope（刻意不测）

- 真实 LLM 抽 tag 质量、真实 DeepSeek 精排质量（外网 + 主观）
- 大规模性能压测（当前 < 200 篇 + 49 工具，不做）
- 中文分词语言学准确率（二元组够用，不做分词器 benchmark）
- 前端像素/E2E（手测搜索页高亮与标签筛选即可）
- 旧 `tool_chunks` 历史数据迁移的线上回滚演练（只测脚本幂等）
- 向量召回对比（已停用，无此口径）

## 4. Risk hotspots

| Area | Why risky | Coverage intent |
| --- | --- | --- |
| 发布钩子漏调用 | 新文章搜不到、旧文章删了还能搜 | 路由级测试覆盖 POST/PUT/publish/archive/fork/delete |
| 切片边界 | 空正文、纯英文、超长正文、多级标题 | `contentChunker` 纯函数单测边界表 |
| 手工 tag 被覆盖 | 自动规则刷新会冲掉人工标注 | 先写 manual 再跑 auto，断言 manual 仍在 |
| FTS 语法注入 | 用户输入 `"`、`*`、`OR` 触发 FTS5 报错 | 转义单测 + 接口 200 断言 |
| FTS 与 LIKE 两套排序 | 兜底结果与主路差异过大 | 只断言命中集合与上限，不断言具体顺序 |
| 新旧同源漂移 | Agent/MCP 又各写一份检索 | 断言 `tools.js` 调用 `searchContent`；MCP 读同一 specs |

## 5. Gate

- `cd 404home && npm --prefix server test` 全绿（新增 `content-search-p0.test.js` 及发布钩子用例）
- `npm run reindex:content` 可重复执行；`tool_chunks` 不再被新链路读写
- 代码检索 `grep -r "EMBEDDING_" 404home/server 404home/src 404home/mcp-server` 无非测试/文档命中
- `npm run eval:agent` 落盘 `env.mode` 为 `fts` 或 `like`，无 `env.embedding`
