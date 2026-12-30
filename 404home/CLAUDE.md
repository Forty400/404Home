<!-- 由 scripts/sync-agent-rules.mjs 从根目录 AGENTS.md 自动生成，勿手改；改规则请改 AGENTS.md 后运行 node scripts/sync-agent-rules.mjs -->
# AI_SPACE / 404Home 规则入口（Claude Code / 以 404home 为根打开时的入口）

规则真源：根目录 `AGENTS.md`。**开始任务前先读它，全文遵守。**

硬红线速览：
- 检索 = 切片 + 标签 + SQLite FTS5；不用 embedding / 向量库 / EMBEDDING_*。
- 索引同步唯一入口 `contentIndex.syncSource`；Agent 工具 schema 唯一来源 `shared/agent-tool-specs.json`，MCP 读同一份。
- 对外数字只来自真实 `npm run eval:*` 输出；禁止「向量召回 / 双路召回 / RRF」表述。
- 改检索/发布/工具/Agent 前按 SPDD 顺序：ADR → 测试边界/条例 → 资产规范 → 代码+测试。
- 最少必要代码、不新增依赖；不做冻结边界外功能。
