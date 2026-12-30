# RAG Index

| ID | Title | Tags | Path |
| --- | --- | --- | --- |
| kh-001 | 404Home 产品与架构概览（作品集主角=试用计费） | 404home, architecture, portfolio | knowledge/404home-overview.md |
| kh-002 | 404Home 部署与运维 | 404home, deploy, ops | knowledge/404home-deploy.md |
| kh-003 | SPDD 在本仓库的用法（四层资产 + SDD/TDD + Superpowers/Ponytail） | spdd, process, sdd, tdd, adr, superpowers, ponytail | knowledge/spdd-usage.md |
| kh-004 | 工具详情页约定 | 404home, frontend, tools | knowledge/404home-tool-detail.md |
| kh-005 | 详情页相关工具推荐 | 404home, frontend, tools | knowledge/404home-related-tools.md |
| kh-006 | 404Home 主题色（亮/暗/系统） | 404home, frontend, theme | knowledge/404home-theme.md |
| kh-007 | 404Home UAT 账号与用户测试指导 | 404home, uat, auth, qa | knowledge/404home-uat.md |
| kh-008 | 404Home 工具智能检索（RAG + MCP） | 404home, rag, mcp, search | knowledge/404home-tool-rag-mcp.md |
| kh-009 | 404Home Trial SSE 流式 + LLM 适配 | 404home, trial, sse, llm, billing | knowledge/404home-trial-sse.md |
| kh-010 | 站内内容检索（切片 + 标签 + FTS5，停用 embedding） | 404home, search, fts5, tag, agent, mcp | knowledge/404home-content-search.md |
| kh-011 | AI 研究员（站内 AI 周报 + 联网研究员合并，/research） | 404home, research, report, agent, web-search, export | knowledge/404home-web-research.md |

> 分模块资产：`1-资产规范/` · `3-测试边界/` · `4-测试条例/`（Harness H01–H18 见 `1-资产规范/404home-harness-modules.md`）。  
> **完整性审查底稿**：`analysis/20261125-harness-module-requirements.md`。  
> **已落地 P0 · 采集审稿**：分析/画布 `20261125-article-ingest-review`；ADR-20261125；admin 待审/写稿/回收站；`server/ingest/` 静默采集（待审≥20 停采）。  

> 进行中规划：DeepSeek 试用纲领见 `1-资产规范/404home-deepseek-trial.md`；分析/画布见 `analysis/20261007-deepseek-trial.md`、`canvases/20261007-deepseek-trial-roadmap.md`。  
> **内容检索（2026-12-30 决策）**：停用 embedding 向量链，改为「发布即切片 + 标签 + FTS5」+ Agent skill 同源；ADR-20261230；知识块 kh-010。
> **AI 研究员（2026-12-30 决策）**：站内 AI 周报 + 联网研究员合并为 `/research`（只读报告 + md/doc/打印 PDF 导出）；ADR-20261230-web-research-report；知识块 kh-011。
> **工具 RAG + MCP（已落地 P0）**：画布 `canvases/20261105-tool-rag-mcp.md`；HANDOFF / `404home/AI指导文档/`；技术说明 `404home/docs/智能检索-技术说明.md`（向量/RRF 部分待按 20261230 改写）。
