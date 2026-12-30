<template>
  <div class="page research-page">
    <div class="container">
      <header class="rp-head">
        <div>
          <h1>AI 研究员</h1>
          <p class="sub">输入主题或选一个套路，研究员检索站内 / 联网资料，产出一份带来源的报告。</p>
        </div>
        <div v-if="user" class="balance-chip">
          <span>余额</span>
          <strong>¥{{ (user.balance_cents / 100).toFixed(2) }}</strong>
          <em>/ ¥{{ (user.balance_cap_cents / 100).toFixed(2) }}</em>
        </div>
      </header>

      <div v-if="!ready" class="card-panel state">加载中…</div>

      <div v-else-if="!user" class="preview card-panel">
        <div class="preview-copy">
          <h2>先看一份示例报告，再登录试用</h2>
          <p>
            AI 研究员按你选的套路检索站内文章与工具库（可选联网），生成一份带来源的 Markdown 报告，可导出
            Markdown / Word / 打印 PDF。
          </p>
          <ul class="quota-list">
            <li>未登录不会调用模型，右侧仅为示例报告</li>
            <li>登录后可用站内检索；联网模式需站点配置搜索服务</li>
            <li>按用量从钱包余额扣费，单次约几分钱；每日有次数上限</li>
          </ul>
          <div class="actions">
            <button type="button" class="btn btn-primary" @click="openLogin({ redirect: '/research' })">
              登录后试用
            </button>
            <button type="button" class="btn btn-ghost" @click="openRegister({ redirect: '/research' })">
              注册
            </button>
          </div>
        </div>
        <div class="demo-rep" aria-hidden="true">
          <h4>2026 年第 52 周 AI 行业周报 <span class="sk">AI 周报</span></h4>
          <p class="tiny">示例 · 不扣费</p>
          <div class="ln"></div>
          <div class="ln w70"></div>
          <p class="demo-h"><b>关键动态</b></p>
          <div class="ln"></div>
          <div class="ln w45"></div>
          <div class="ln"></div>
          <p class="demo-src">来源：站内 3 条</p>
        </div>
      </div>

      <div v-else class="rp-layout">
        <div v-if="sidebarOpen" class="side-mask" @click="sidebarOpen = false" />
        <aside class="sidebar card-panel" :class="{ open: sidebarOpen }">
          <div class="side-top">
            <button type="button" class="btn btn-primary new-btn" @click="newResearch">＋ 新研究</button>
            <button type="button" class="side-close" aria-label="关闭列表" @click="sidebarOpen = false">
              ×
            </button>
          </div>
          <p class="side-label">历史报告</p>
          <ul class="hist">
            <li v-if="!reports.length" class="side-empty">暂无报告，发起一次研究开始</li>
            <li
              v-for="r in reports"
              :key="r.id"
              class="hist-item"
              :class="{ active: current && current.id === r.id }"
            >
              <button type="button" class="hist-main" @click="openReport(r.id)">
                <b>{{ r.title || r.query || '未命名报告' }}</b>
                <span>
                  <span class="sk">{{ skillName(r.skill) }}</span>
                  {{ r.status === 'running' ? '研究中…' : formatTime(r.created_at) }}
                </span>
              </button>
              <button
                type="button"
                class="hist-del"
                title="删除"
                aria-label="删除报告"
                @click.stop="removeReport(r.id)"
              >
                ×
              </button>
            </li>
          </ul>
        </aside>

        <section class="main card-panel">
          <!-- 空态：输入 -->
          <template v-if="!current">
            <div class="main-toolbar">
              <button type="button" class="btn btn-ghost sm menu-btn" @click="sidebarOpen = !sidebarOpen">
                历史报告
              </button>
            </div>
            <h2 class="compose-title">想研究什么？</h2>
            <p class="sub">先选套路（决定报告结构），再写主题；也可以直接点下面的预设提示词。</p>

            <div class="skill-tabs" role="tablist" aria-label="研究套路">
              <button
                v-for="s in skills"
                :key="s.id"
                type="button"
                role="tab"
                class="skill-tab"
                :class="{ on: s.id === activeSkillId }"
                :aria-selected="s.id === activeSkillId ? 'true' : 'false'"
                @click="selectSkill(s.id)"
              >
                {{ s.icon }} {{ s.name }}
              </button>
            </div>

            <div class="presets">
              <span>试试</span>
              <button
                v-for="p in presets"
                :key="p"
                type="button"
                class="chip"
                @click="applyPreset(p)"
              >
                {{ p }}
              </button>
            </div>

            <textarea
              v-model="draft"
              class="q"
              rows="4"
              maxlength="2000"
              placeholder="例如：帮我看下最近 AI 行业有什么新闻"
              aria-label="研究主题"
              @keydown.ctrl.enter.prevent="start"
              @keydown.meta.enter.prevent="start"
            />

            <div class="compose-foot">
              <span class="seg-label">检索来源</span>
              <div class="seg" role="group" aria-label="检索来源">
                <button type="button" :class="{ on: mode === 'site' }" @click="setMode('site')">
                  站内
                </button>
                <button
                  type="button"
                  :class="{ on: mode === 'web' }"
                  :disabled="!meta.available.web"
                  :title="!meta.available.web ? '未配置搜索服务' : ''"
                  @click="setMode('web')"
                >
                  联网<span v-if="!meta.available.web"> 🔒</span>
                </button>
                <button
                  type="button"
                  :class="{ on: mode === 'mixed' }"
                  :disabled="!meta.available.web"
                  :title="!meta.available.web ? '未配置搜索服务' : ''"
                  @click="setMode('mixed')"
                >
                  混合<span v-if="!meta.available.web"> 🔒</span>
                </button>
              </div>
              <button
                type="button"
                class="btn btn-primary go"
                :disabled="running || !draft.trim()"
                @click="start"
              >
                {{ running ? '研究中…' : '开始研究 →' }}
              </button>
            </div>
            <p class="fine">
              单次最多 8 步 · 联网模式最多 4 次搜索 + 4 次抓取 · 报告仅本人可见<template
                v-if="!meta.available.web"
              >
                · 未配搜索 key 时只能站内检索</template
              >
            </p>
            <p v-if="notice" class="notice" :class="{ err: noticeIsError }">{{ notice }}</p>
          </template>

          <!-- 生成中 / 报告 -->
          <template v-else>
            <div class="run-head">
              <button type="button" class="btn btn-ghost sm menu-btn" @click="sidebarOpen = !sidebarOpen">
                历史
              </button>
              <div class="run-title">
                <h2>{{ current.title || current.query }}</h2>
                <div class="q-line">
                  {{ skillName(current.skill) }} · {{ modeLabel(current.mode)
                  }}<span v-if="current.steps"> · 已用 {{ current.steps }} 步</span>
                </div>
              </div>
              <span class="status" :class="current.status"><span class="dot" />{{ statusLabel(current.status) }}</span>
              <button
                v-if="current.streaming"
                type="button"
                class="btn btn-ghost sm"
                @click="stop"
              >
                停止生成
              </button>
            </div>

            <div v-if="current.degraded" class="notice info">
              {{ current.degradedNotice || '未配置搜索服务，已改用站内检索（报告仅基于站内文章与工具库）' }}
            </div>
            <div v-if="current.truncated" class="notice">
              已达到 8 步研究上限，报告可能不完整；可以换个更具体的主题重新研究。
            </div>
            <p v-if="notice" class="notice" :class="{ err: noticeIsError }">{{ notice }}</p>

            <div v-if="!current.streaming && current.content" class="actions no-print">
              <button type="button" class="btn btn-ghost sm" @click="exportReport('md')">
                导出 Markdown
              </button>
              <button type="button" class="btn btn-ghost sm" @click="exportReport('doc')">
                导出 Word
              </button>
              <button type="button" class="btn btn-ghost sm" @click="exportReport('pdf')">
                打印 / PDF
              </button>
              <button type="button" class="btn btn-ghost sm push" @click="rerun">↻ 重新研究</button>
            </div>

            <div v-if="current.agentSteps.length" class="trace no-print">
              <button type="button" class="trace-hd" @click="toggleSteps(current)">
                <span class="dot" :class="{ live: current.streaming }" />
                <span>{{ current.streaming ? '研究过程' : '查看研究过程' }} · {{ current.agentSteps.length }} 步</span>
                <span class="caret">{{ current.stepsOpen ? '▾' : '▸' }}</span>
              </button>
              <ol v-if="current.stepsOpen" class="trace-list">
                <li
                  v-for="(s, i) in current.agentSteps"
                  :key="s.id || i"
                  class="trace-step"
                  :class="s.status"
                >
                  <span class="i">{{ stepIndexLabel(i) }}</span>
                  <span class="n">{{ s.name }}</span>
                  <span class="a">{{ argsText(s.args) }}</span>
                  <span class="r">{{ resultText(s) }}</span>
                </li>
              </ol>
            </div>

            <div class="md report-body">
              <MarkdownView v-if="current.content" :content="current.content" />
              <p v-else-if="current.streaming" class="streaming-hint">
                研究员正在检索与整理资料…<span class="blink">▍</span>
              </p>
              <p v-else class="streaming-hint">没有生成正文内容，请换个主题重试。</p>
            </div>

            <div v-if="current.sources && current.sources.length" class="srcs report-sources">
              <h3>来源</h3>
              <ol>
                <li v-for="s in current.sources" :key="s.url">
                  <span class="k" :class="s.type">{{ s.type === 'site' ? '站内' : '联网' }}</span>
                  <a
                    v-if="sourceHref(s)"
                    :href="sourceHref(s)"
                    :target="s.type === 'site' ? undefined : '_blank'"
                    rel="noopener noreferrer"
                    >{{ s.title }}</a
                  >
                  <span v-else class="t">{{ s.title }}</span>
                  <span class="u">{{ s.url }}</span>
                </li>
              </ol>
            </div>
            <div
              v-else-if="!current.streaming && current.content"
              class="notice"
            >
              未检索到可引用来源，以下内容基于模型知识，请自行核实。
            </div>
          </template>
        </section>
      </div>
    </div>
  </div>
</template>

<script>
import { onMounted } from 'vue'
import MarkdownView from '@/components/MarkdownView.vue'
import { useAuthModal } from '@/composables/useAuthModal'
import { useResearchRun } from '@/composables/useResearchRun'

export default {
  name: 'ResearchView',
  components: { MarkdownView },
  setup() {
    const { openLogin, openRegister, tick } = useAuthModal()
    const research = useResearchRun({ authTick: tick })
    onMounted(research.loadUser)
    return { ...research, openLogin, openRegister }
  }
}
</script>

<style scoped>
.research-page {
  min-height: 60vh;
}
.rp-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.rp-head h1 {
  margin: 0 0 4px;
  font-family: var(--font-display);
  font-size: 1.7rem;
}
.rp-head .sub {
  margin: 0;
  color: var(--ink-soft);
  font-size: 0.92rem;
}
.balance-chip {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 0.4rem 0.85rem;
  border-radius: 999px;
  background: var(--accent-soft);
  border: 1px solid var(--line);
  font-size: 0.9rem;
}
.balance-chip strong {
  color: var(--accent);
  font-size: 1.05rem;
}
.balance-chip em {
  font-style: normal;
  color: var(--ink-soft);
  font-size: 0.85rem;
}
.state {
  padding: 28px 22px;
}

/* 未登录预览 */
.preview {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 20px;
  padding: 22px;
  align-items: start;
}
.preview-copy h2 {
  margin: 0 0 8px;
  font-size: 1.2rem;
  font-family: var(--font-display);
}
.preview-copy p {
  margin: 0;
  color: var(--ink-soft);
  line-height: 1.6;
}
.quota-list {
  margin: 12px 0 0;
  padding-left: 1.1rem;
  color: var(--ink-soft);
  font-size: 0.9rem;
  line-height: 1.55;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 14px 0;
}
.actions .push {
  margin-left: auto;
}
.demo-rep {
  padding: 16px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--ink) 3%, var(--bg));
  border: 1px solid var(--line);
}
.demo-rep h4 {
  margin: 0 0 4px;
  font-size: 0.98rem;
}
.demo-rep .sk {
  margin-left: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 0.72rem;
  font-weight: 500;
}
.demo-rep .tiny {
  margin: 0 0 10px;
  color: var(--ink-soft);
  font-size: 0.75rem;
}
.ln {
  height: 8px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--ink) 8%, transparent);
  margin-bottom: 8px;
}
.ln.w70 {
  width: 70%;
}
.ln.w45 {
  width: 45%;
}
.demo-h {
  margin: 10px 0 6px;
}
.demo-src {
  margin: 10px 0 0;
  color: var(--accent);
  font-size: 0.85rem;
}

/* 工作区 */
.rp-layout {
  display: grid;
  grid-template-columns: 250px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}
.sidebar {
  display: flex;
  flex-direction: column;
  padding: 12px;
  position: sticky;
  top: 74px;
  max-height: calc(100vh - 96px);
  overflow: hidden;
}
.side-top {
  display: flex;
  gap: 8px;
  align-items: center;
}
.new-btn {
  flex: 1;
}
.side-close {
  display: none;
  border: none;
  background: transparent;
  font-size: 1.4rem;
  line-height: 1;
  color: var(--ink-soft);
  cursor: pointer;
  padding: 4px 8px;
}
.side-label {
  margin: 12px 0 8px;
  font-size: 0.8rem;
  color: var(--ink-soft);
}
.hist {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  display: grid;
  gap: 4px;
  align-content: start;
}
.side-empty {
  color: var(--ink-soft);
  font-size: 0.88rem;
  padding: 8px 4px;
}
.hist-item {
  display: flex;
  align-items: stretch;
  border-radius: 10px;
  border: 1px solid transparent;
}
.hist-item:hover,
.hist-item.active {
  background: var(--accent-soft);
  border-color: var(--line);
}
.hist-main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 3px;
  text-align: left;
  background: none;
  border: none;
  padding: 8px 6px 8px 10px;
  cursor: pointer;
  color: var(--ink);
}
.hist-main b {
  font-size: 0.88rem;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hist-main span {
  font-size: 0.75rem;
  color: var(--ink-soft);
  display: flex;
  align-items: center;
  gap: 6px;
}
.hist-main .sk {
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: var(--accent);
}
.hist-del {
  border: none;
  background: transparent;
  color: var(--ink-soft);
  font-size: 1.1rem;
  padding: 0 8px;
  cursor: pointer;
  opacity: 0;
}
.hist-item:hover .hist-del,
.hist-item.active .hist-del {
  opacity: 1;
}
.hist-del:hover {
  color: var(--hot);
}

.main {
  padding: 20px 22px;
  min-width: 0;
}
.main-toolbar {
  display: none;
}
.compose-title {
  margin: 0 0 4px;
  font-family: var(--font-display);
  font-size: 1.3rem;
}
.main .sub {
  margin: 0 0 14px;
  color: var(--ink-soft);
  font-size: 0.9rem;
}
.skill-tabs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.skill-tab {
  border: 1px solid var(--line);
  background: var(--bg-elevated);
  color: var(--ink-soft);
  border-radius: 999px;
  padding: 0.4rem 0.85rem;
  font-size: 0.86rem;
  cursor: pointer;
  white-space: nowrap;
}
.skill-tab.on {
  background: var(--accent-soft);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
  color: var(--accent);
  font-weight: 600;
}
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 12px;
}
.presets > span {
  font-size: 0.78rem;
  color: var(--ink-soft);
}
.chip {
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--ink) 3%, var(--bg));
  color: var(--ink);
  border-radius: 999px;
  padding: 0.32rem 0.75rem;
  font-size: 0.82rem;
  cursor: pointer;
}
.chip:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.q {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--bg-elevated);
  color: var(--ink);
  padding: 0.75rem 0.9rem;
  font-size: 0.95rem;
  line-height: 1.6;
  resize: vertical;
  min-height: 96px;
  font-family: inherit;
}
.q:focus {
  outline: none;
  border-color: var(--accent);
}
.compose-foot {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.seg-label {
  font-size: 0.8rem;
  color: var(--ink-soft);
}
.seg {
  display: inline-flex;
  border: 1px solid var(--line);
  border-radius: 999px;
  overflow: hidden;
  background: var(--bg-elevated);
}
.seg button {
  border: none;
  background: transparent;
  padding: 0.42rem 0.8rem;
  font-size: 0.84rem;
  color: var(--ink-soft);
  cursor: pointer;
}
.seg button + button {
  border-left: 1px solid var(--line);
}
.seg button.on {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.seg button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.go {
  margin-left: auto;
}
.go:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.fine {
  margin: 10px 0 0;
  font-size: 0.78rem;
  color: var(--ink-soft);
}

/* 报告视图 */
.run-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.run-title {
  flex: 1;
  min-width: 200px;
}
.run-title h2 {
  margin: 0 0 4px;
  font-size: 1.25rem;
  font-family: var(--font-display);
}
.q-line {
  font-size: 0.82rem;
  color: var(--ink-soft);
}
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.82rem;
  color: var(--ink-soft);
  padding: 0.25rem 0.7rem;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--bg-elevated);
  white-space: nowrap;
}
.status .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ink-soft);
}
.status.done .dot {
  background: #16a34a;
}
.status.running .dot {
  background: var(--accent);
  animation: pulse 1.2s ease-in-out infinite;
}
.status.error .dot {
  background: var(--hot);
}
@keyframes pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}
.notice {
  margin: 10px 0;
  padding: 0.6rem 0.85rem;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--ink) 3%, var(--bg));
  color: var(--ink-soft);
  font-size: 0.86rem;
  line-height: 1.55;
}
.notice.info {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--line));
  background: var(--accent-soft);
  color: var(--ink);
}
.notice.err {
  border-color: color-mix(in srgb, var(--hot) 40%, var(--line));
  color: var(--hot);
}
.trace {
  border: 1px solid var(--line);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ink) 2%, var(--bg));
  margin: 12px 0;
  overflow: hidden;
}
.trace-hd {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0.55rem 0.8rem;
  border: none;
  background: transparent;
  color: var(--ink-soft);
  font-size: 0.84rem;
  cursor: pointer;
  text-align: left;
}
.trace-hd .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ink-soft);
}
.trace-hd .dot.live {
  background: var(--accent);
  animation: pulse 1.2s ease-in-out infinite;
}
.trace-hd .caret {
  margin-left: auto;
}
.trace-list {
  list-style: none;
  margin: 0;
  padding: 0 0.8rem 0.6rem;
  display: grid;
  gap: 4px;
}
.trace-step {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 0.8rem;
  color: var(--ink-soft);
  padding: 2px 0;
}
.trace-step .i {
  width: 18px;
  color: var(--ink-soft);
  flex: none;
}
.trace-step .n {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  color: var(--ink);
  flex: none;
}
.trace-step .a {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 0.75rem;
}
.trace-step .r {
  flex: none;
  color: var(--ink-soft);
}
.trace-step.err .r {
  color: var(--hot);
}
.report-body {
  margin-top: 14px;
  font-size: 0.95rem;
  line-height: 1.75;
  overflow-wrap: anywhere;
}
.streaming-hint {
  color: var(--ink-soft);
  font-size: 0.9rem;
}
.blink {
  animation: pulse 1s step-end infinite;
}
.srcs {
  margin-top: 18px;
  padding-top: 12px;
  border-top: 1px dashed var(--line);
}
.srcs h3 {
  margin: 0 0 8px;
  font-size: 0.95rem;
}
.srcs ol {
  margin: 0;
  padding-left: 1.3rem;
  display: grid;
  gap: 6px;
}
.srcs li {
  font-size: 0.86rem;
  line-height: 1.5;
}
.srcs .k {
  display: inline-block;
  margin-right: 6px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 0.72rem;
  border: 1px solid var(--line);
  color: var(--ink-soft);
}
.srcs .k.site {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 40%, var(--line));
  background: var(--accent-soft);
}
.srcs a {
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.srcs a:hover {
  color: var(--accent);
}
.srcs .u {
  margin-left: 6px;
  color: var(--ink-soft);
  font-size: 0.76rem;
  word-break: break-all;
}
.menu-btn {
  display: none;
}
.side-mask {
  display: none;
}

@media (max-width: 900px) {
  .preview {
    grid-template-columns: 1fr;
  }
  .rp-layout {
    grid-template-columns: 1fr;
  }
  .menu-btn {
    display: inline-flex;
  }
  .main-toolbar {
    display: block;
    margin-bottom: 8px;
  }
  .sidebar {
    position: fixed;
    z-index: 40;
    left: 0;
    top: 0;
    bottom: 0;
    width: min(300px, 86vw);
    max-height: none;
    border-radius: 0;
    transform: translateX(-105%);
    transition: transform 0.2s ease;
  }
  .sidebar.open {
    transform: translateX(0);
  }
  .side-close {
    display: inline-block;
  }
  .side-mask {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 35;
    background: color-mix(in srgb, var(--ink) 40%, transparent);
  }
  .skill-tabs,
  .presets {
    flex-wrap: nowrap;
    overflow-x: auto;
    padding-bottom: 4px;
    -webkit-overflow-scrolling: touch;
  }
  .skill-tab,
  .chip {
    flex: none;
  }
  .go {
    margin-left: 0;
  }
  .actions .push {
    margin-left: 0;
  }
  .main {
    padding: 16px 14px;
  }
  .run-title h2 {
    font-size: 1.1rem;
  }
}
</style>

<!-- Print / PDF: only the report body and sources are printed -->
<style>
@media print {
  .header,
  .footer,
  .cs-root,
  .research-page .sidebar,
  .research-page .side-mask,
  .research-page .menu-btn,
  .research-page .no-print,
  .research-page .actions,
  .research-page .notice,
  .research-page .run-head .status,
  .research-page .run-head .btn {
    display: none !important;
  }
  .research-page {
    padding: 0 !important;
  }
  .research-page .rp-head {
    margin-bottom: 8px;
  }
  .research-page .rp-layout {
    display: block !important;
  }
  .research-page .main {
    border: none !important;
    box-shadow: none !important;
    padding: 0 !important;
  }
  .research-page .report-body,
  .research-page .report-sources {
    color: #111 !important;
  }
  .research-page .report-body a,
  .research-page .report-sources a {
    color: #111 !important;
  }
}
</style>
