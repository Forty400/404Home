# 测试条例 · 站内内容检索（切片 + 标签 + FTS5）

- Status: active
- Related ADR: `docs/spdd/2-adr决策/ADR-20261230-content-search-fts-tag.md`
- Related boundary: `docs/spdd/3-测试边界/404home-content-search.md`
- Related spec: `docs/spdd/1-资产规范/404home-content-search.md`
- Code tests: `404home/server/test/content-search-p0.test.js`（实现时创建）、`404home/server/test/agent-tools-p0.test.js`（改）
- Updated: 2026-12-30

## Cases

### TC-CS01 · 发布文章即同步切片，返回即可搜

- Priority: P0
- **Given**: 库中无该文章 chunks
- **When**: `POST /api/posts` 且 `lifecycle='published'`（或对草稿调 `POST /api/posts/:id/publish`）
- **Then**: `content_chunks` 出现该 `source_type='post', source_id=id` 的 ≥1 条；紧接着 `searchContent({q: 标题关键词})` 能命中该文章
- **Notes**: 路由级集成测试；草稿/待审/归档不进入索引

### TC-CS02 · 变更/删除路径同步清理与重建

- Priority: P0
- **Given**: 已发布的文章已有 chunks
- **When**: 依次 PUT 改正文 → `POST /:id/archive` → `POST /:id/restore`（draft）→ `POST /:id/fork` → `DELETE /:id`
- **Then**: PUT 后 chunks 按新正文重建；archive/restore 到 draft 后该文章 chunks 为 0；fork 生成新 id 且有独立 chunks；delete 后 chunks 与 FTS 行均为 0，搜索不再返回
- **Notes**: 一句断言一个路径，避免串因

### TC-CS03 · 切片规则边界

- Priority: P0
- **Given**: 长文（含 `##`/`###` 多级标题、Markdown 加粗/链接/代码块、HTML 标签）、空正文、纯英文、超长单段
- **When**: 调 `contentChunker.chunkPost(post)`
- **Then**: 每片 `text` 去除 Markdown/HTML 标记、非空、长度 ≤1000；目标片长 300–500（超长段可超，但需 ≤1000）；`idx` 从 0 连续；`heading` 为当前所属标题路径（`H2 > H3`）；空正文返回 `[]`；总片数 ≤200
- **Notes**: 纯函数单测，固定输入固定输出

### TC-CS04 · 工具也走同一套切片模型

- Priority: P1
- **Given**: 一条 tool（name/summary/tags/scenario 非空）
- **When**: `syncSource('tool', id)`
- **Then**: `content_chunks` 中 `source_type='tool'` 产生 name/summary/tags/scenario/card 字段片；重复 `syncSource` 幂等（片数不变）
- **Notes**: 替代原 `toolIndex` / `tool_chunks` 行为

### TC-CS05 · 标签归一化、手工优先与来源标记

- Priority: P0
- **Given**: 文章手工 tag 为 `["AI 绘画", "免费", "ai 绘画"]`
- **When**: 保存后触发 `syncSource`（含规则自动 tag）
- **Then**: 落库 tag 去重归一化为 `ai 绘画`、`免费`（trim + lower + 去重，长度 ≤20）；`content_tags.source='manual'`；自动 tag 只新增 `source='auto'` 项，不删改 manual 项；同一 tag 不重复插行
- **Notes**: 别名映射 `AI 绘画 → ai绘画` 是否合并由词表决定，断言以词表为准

### TC-CS06 · 自动 tag 失败不阻断发布

- Priority: P1
- **Given**: `CONTENT_AUTOTAG_LLM=1` 且 LLM 调用抛错/超时（stub 模拟）
- **When**: 发布文章
- **Then**: 发布仍成功（2xx），chunks 正常写入，自动 tag 为空或仅有规则命中，接口不返回 500
- **Notes**: 规则打 tag 始终同步执行，不受开关影响

### TC-CS07 · FTS5 中文二元组命中与权重排序

- Priority: P0
- **Given**: 3 篇文章：A 标题含「DeepSeek 教程」、B 正文含一次「deepseek」、C 含 tag「deepseek」；`content_fts` 已同步
- **When**: `searchContent({ q: 'DeepSeek 教程' })`
- **Then**: 返回 200；A 排名高于 B；结果项含 `snippet`（非空、≤160 字）、`heading`、`tags`、`score`；`meta.mode='fts'`
- **Notes**: 中文查询按二元组切词；权重只断言相对高低，不锁死具体分数

### TC-CS08 · 按 tag / 类型过滤

- Priority: P1
- **Given**: 库中工具与文章各有若干，文章 X 带 tag「MCP」
- **When**: `searchContent({ q:'协议', tags:['mcp'], types:['post'] })`
- **Then**: 结果只含文章且均带该 tag；`types:['tool']` 只返回工具；不传 `tags`/`types` 时两者都可能返回
- **Notes**: tag 匹配忽略大小写

### TC-CS09 · 零命中与 FTS 兜底

- Priority: P0
- **Given**: 正常库；另造一个 FTS 查询抛异常的场景（stub/临时 drop fts 表）
- **When**: 查询随机 UUID → `searchContent`；再查询抛异常场景
- **Then**: 前者 200 + `items=[]` + `meta.mode='fts'` 且 `degraded=false`；后者回退 LIKE，200 + `meta.mode='like'` + `degraded=true` + `meta.notice` 非空
- **Notes**: 对应原 smart-search TC-08 的语义迁移

### TC-CS10 · FTS 查询注入转义

- Priority: P0
- **Given**: 任意已索引数据
- **When**: `q` 为 `"`, `*`, `OR`, `NEAR(`, `a" OR b`, `foo*` 等
- **Then**: 均不抛错、不 500；返回 200（可为空列表）；不得把原始 `MATCH` 语法透传
- **Notes**: 转义函数单测 + 接口级断言

### TC-CS11 · 回填脚本幂等

- Priority: P1
- **Given**: fixture 库含 N 篇文章
- **When**: 连续执行 `reindexAllContent()` 两次（或 `npm run reindex:content` 两次）
- **Then**: 两次后 `content_chunks` 行数一致、内容一致；无重复 `(source_type, source_id, idx)`
- **Notes**: 命令 exit 0，stdout 打印篇数/片数

### TC-CS12 · Agent / MCP 同源与 skill 契约

- Priority: P0
- **Given**: `DEEPSEEK_STUB=1`
- **When**: 读取 `shared/agent-tool-specs.json`；`tools.js` 执行 `search_articles({query:'MCP'})`、`get_article({idOrSlug:'不存在'})`；`mcp-server` 列工具
- **Then**: specs 含 `search_articles`、`get_article` 且参数名与实现一致；`search_articles` 结果与直接调 `searchContent` 同源（同样命中）；`get_article` 不存在时返回 `{ok:false,error}` 不 throw；MCP `ListTools` 名称含 5 个工具（原 3 + 新 2）
- **Notes**: 保留原 `agent-tools-p0` 对 `{ok}`/4KB/ms 的断言

### TC-CS13 · embedding 链路已清退

- Priority: P1
- **Given**: 仓库源码（非测试/文档）
- **When**: 扫描 `404home/server`、`404home/src`、`404home/mcp-server`、`404home/shared`
- **Then**: 无 `EMBEDDING_`、`require('../services/embeddings')`、`vectorRetrieve`、`embedding_json` 的有效引用；`eval-agent.js` 输出对象无 `env.embedding`
- **Notes**: 用 `npm test` 中的静态扫描用例或 CI grep 均可以，实现时二选一

## Traceability

| Case | Boundary section | Spec / ADR |
| --- | --- | --- |
| TC-CS01–02 | In scope 发布钩子 | ADR 第 4 条；资产规范 §2.1 / §2.4 |
| TC-CS03–04 | In scope 切片规则 | ADR 第 2、5 条；资产规范 §2.2 |
| TC-CS05–06 | In scope 标签 | ADR 第 3、7 条；资产规范 §2.3 |
| TC-CS07–10 | In scope 检索与注入 | ADR 第 6 条；资产规范 §2.5 |
| TC-CS11 | In scope 回填 | ADR Follow-ups；资产规范 §2.6 |
| TC-CS12 | In scope Agent skill | ADR 第 8 条；资产规范 §2.7 |
| TC-CS13 | Gate | ADR 第 1、9 条；资产规范 §2.8 |
