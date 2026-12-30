#!/usr/bin/env node
// 从根目录 AGENTS.md（唯一真源）生成所有 Agent 工具的规则入口。
// 用法：node scripts/sync-agent-rules.mjs          写入/更新全部入口
//       node scripts/sync-agent-rules.mjs --check  只校验，不一致 exit 1
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').trimEnd();
const checkOnly = process.argv.includes('--check');

const BANNER = '<!-- 由 scripts/sync-agent-rules.mjs 从根目录 AGENTS.md 自动生成，勿手改；改规则请改 AGENTS.md 后运行 node scripts/sync-agent-rules.mjs -->';

const HARD_LINES = [
  '检索 = 切片 + 标签 + SQLite FTS5；不用 embedding / 向量库 / EMBEDDING_*。',
  '索引同步唯一入口 `contentIndex.syncSource`；Agent 工具 schema 唯一来源 `shared/agent-tool-specs.json`，MCP 读同一份。',
  '对外数字只来自真实 `npm run eval:*` 输出；禁止「向量召回 / 双路召回 / RRF」表述。',
  '改检索/发布/工具/Agent 前按 SPDD 顺序：ADR → 测试边界/条例 → 资产规范 → 代码+测试。',
  '最少必要代码、不新增依赖；不做冻结边界外功能。',
];

const shell = (tool) => `${BANNER}
# AI_SPACE / 404Home 规则入口（${tool}）

规则真源：根目录 \`AGENTS.md\`。**开始任务前先读它，全文遵守。**

硬红线速览：
${HARD_LINES.map((l) => `- ${l}`).join('\n')}
`;

const front = (fm) => `---\n${fm}\n---\n\n`;

const targets = {
  'CLAUDE.md': shell('Claude Code'),
  'GEMINI.md': shell('Gemini CLI'),
  '.github/copilot-instructions.md': shell('GitHub Copilot'),
  '.windsurfrules': shell('Windsurf'),
  '.clinerules': shell('Cline'),
  '.roorules': shell('Roo Code'),
  '.kiro/steering/404home.md': front('inclusion: always') + shell('Kiro'),
  'CONVENTIONS.md': shell('Aider'),
  '404home/AGENTS.md': shell('Codex / 以 404home 为根打开时的入口'),
  '404home/CLAUDE.md': shell('Claude Code / 以 404home 为根打开时的入口'),
  '.cursor/rules/404home-content-search.mdc':
    front(
      'description: 404Home 内容检索与工程口径硬约束（AGENTS.md 真源镜像：切片 + 标签 + FTS5，停用 embedding，Agent skill 同源）\nalwaysApply: true'
    ) +
    BANNER +
    '\n\n' +
    source +
    '\n',
  '.workbuddy/skills/404home-rules/SKILL.md':
    front(
      'name: 404home-rules\ndescription: 404Home / AI_SPACE 工作区硬规则（检索用 FTS5+标签 不用 embedding、发布钩子同步、Agent/MCP 工具同源、对外口径红线、SPDD 流程与门禁）。凡涉及 404home 代码、搜索/检索、文章发布、Agent 工具、README/About/简历表述或 SPDD 资产时使用。'
    ) + shell('WorkBuddy 项目技能'),
};

let drift = 0;
for (const [rel, content] of Object.entries(targets)) {
  const fp = path.join(root, rel);
  const cur = fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : null;
  if (cur === content) continue;
  if (checkOnly) {
    drift += 1;
    console.log('DRIFT ' + rel);
    continue;
  }
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, content, 'utf8');
  console.log('wrote ' + rel);
}

if (checkOnly) {
  if (drift) {
    console.log(`FAIL ${drift} 个入口与 AGENTS.md 不一致，运行 node scripts/sync-agent-rules.mjs`);
    process.exit(1);
  }
  console.log('OK 所有 Agent 规则入口与 AGENTS.md 一致');
} else if (drift === 0 && process.argv.length <= 2) {
  console.log('OK 已是最新');
}
