/**
 * Research skills — single source of truth for GET /api/research/meta.
 * A skill only changes the prompt hint / report outline / preset prompts,
 * never the tool permissions of a run.
 */
const SKILLS = [
  {
    id: 'weekly',
    name: 'AI 周报',
    desc: '汇总最近一周站内与行业的 AI 动态，按周报结构输出',
    icon: '▤',
    presets: ['帮我看下最近 AI 行业有什么新闻', '这周 AI 圈最重要的 5 件事', '最近一周有哪些新模型发布'],
    systemHint: '以周报口吻汇总最近一周的动态，优先按主题归类，不要逐条罗列链接；按工具结果里的 date 判断时效，缺少近期资料时明确说明。',
    outline: ['摘要', '关键动态', '影响', '结论']
  },
  {
    id: 'brief',
    name: '产品速览',
    desc: '快速了解某个模型或产品的新版本能力、价格与适用人群',
    icon: '◆',
    presets: ['DeepSeek 12 月新版本性能怎么样', 'GPT-5.2 有什么新能力', 'Kimi 最新版本更新了什么'],
    systemHint: '先给一句话结论，再讲新能力、价格与限制、适合谁；不确定的数字不要编。',
    outline: ['一句话结论', '新能力', '价格与限制', '适合谁']
  },
  {
    id: 'compare',
    name: '竞品对比',
    desc: '对比两个或多个 AI 产品的差异并给出选型建议',
    icon: '⇄',
    presets: ['Cursor 和 Trae 对比', 'DeepSeek 和通义千问哪个适合写代码', 'Claude 和 ChatGPT 哪个适合写代码'],
    systemHint: '先给对比表，再写各自优势与适用场景，最后给出明确建议。',
    outline: ['对比表', '各自优势', '选型建议']
  },
  {
    id: 'select',
    name: '工具选型',
    desc: '根据需求场景推荐合适的 AI 工具，优先引用站内工具库',
    icon: '✓',
    presets: ['团队做知识库选什么 AI 工具', '免费好用的 AI 视频工具推荐', '个人开发者用什么 AI 编程工具'],
    systemHint: '先复述需求，再列候选工具与推荐理由；站内收录的工具优先，给出站内路径。',
    outline: ['需求理解', '候选工具', '推荐与理由']
  },
  {
    id: 'free',
    name: '自由研究',
    desc: '自定义主题，研究员自动拆解检索并输出报告',
    icon: '✦',
    presets: ['自定义主题，研究员自动拆解检索', 'AI 对前端开发的影响', 'RAG 和微调怎么选'],
    systemHint: '自动拆解主题为 1~3 个检索方向，再综合成报告。',
    outline: ['摘要', '关键信息', '分析', '结论']
  }
]

const DEFAULT_SKILL_ID = 'free'

function getSkill(id) {
  const found = SKILLS.find((s) => s.id === id)
  return found || SKILLS.find((s) => s.id === DEFAULT_SKILL_ID)
}

module.exports = { SKILLS, DEFAULT_SKILL_ID, getSkill }
