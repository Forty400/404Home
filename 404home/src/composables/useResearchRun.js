import { computed, reactive, ref, watch } from 'vue'
import { api, clearUserToken, getUserToken } from '@/api'
import {
  normalizeHistorySteps,
  argsText,
  resultText,
  stepsLabel,
  stepIndexLabel
} from '@/utils/agentTrace'

const MODE_LABELS = { site: '站内检索', web: '联网检索', mixed: '混合检索' }
const STATUS_LABELS = { running: '研究中…', done: '已完成', stopped: '已停止', error: '失败' }

function toCurrent(report, { streaming = false } = {}) {
  return reactive({
    id: report.id || null,
    title: report.title || '',
    query: report.query || '',
    skill: report.skill || 'free',
    mode: report.mode || 'site',
    status: report.status || 'done',
    content: report.content_md || '',
    sources: report.sources || [],
    tool_trace: report.tool_trace || [],
    agentSteps: normalizeHistorySteps(report.tool_trace || []),
    steps: report.steps || 0,
    cost_cents: report.cost_cents || 0,
    truncated: !!report.truncated,
    degraded: false,
    degradedNotice: '',
    streaming,
    stepsOpen: false,
    stepsPinned: false,
    thinking: ''
  })
}

/**
 * AI researcher page state: meta/skills, history, SSE run, export.
 * Billing and quota stay on the server; this only drives the /research UI.
 */
export function useResearchRun({ authTick } = {}) {
  const ready = ref(false)
  const user = ref(null)
  const meta = reactive({
    skills: [],
    available: { site: true, web: false },
    dailyLimit: 20,
    usedToday: 0,
    llmConfigured: true
  })
  const reports = ref([])
  const activeSkillId = ref('weekly')
  const mode = ref('site')
  const draft = ref('')
  const current = ref(null)
  const running = ref(false)
  const notice = ref('')
  const noticeIsError = ref(false)
  const sidebarOpen = ref(false)
  let abortCtrl = null

  const skills = computed(() => meta.skills || [])
  const activeSkill = computed(
    () => skills.value.find((s) => s.id === activeSkillId.value) || skills.value[0] || { presets: [], name: '' }
  )
  const presets = computed(() => activeSkill.value.presets || [])

  function skillName(id) {
    const s = skills.value.find((x) => x.id === id)
    return s ? s.name : id || ''
  }
  function modeLabel(m) {
    return MODE_LABELS[m] || m
  }
  function statusLabel(status) {
    return STATUS_LABELS[status] || status
  }
  function formatTime(raw) {
    if (!raw) return ''
    const s = String(raw)
    return s.length >= 16 ? s.slice(5, 16).replace('-', '/') : s
  }
  function sourceHref(src) {
    const url = String((src && src.url) || '')
    if (!url) return ''
    if (/^https?:\/\//i.test(url)) return url
    return url.startsWith('/') ? url : `/${url}`
  }

  async function loadMeta() {
    const res = await api.researchMeta()
    meta.skills = res.skills || []
    meta.available = res.available || { site: true, web: false }
    meta.dailyLimit = res.dailyLimit || 20
    meta.usedToday = res.usedToday || 0
    meta.llmConfigured = res.llmConfigured !== false
    if (res.user) user.value = res.user
    if (!meta.skills.some((s) => s.id === activeSkillId.value) && meta.skills.length) {
      activeSkillId.value = meta.skills[0].id
    }
    if (mode.value !== 'site' && !meta.available.web) mode.value = 'site'
  }

  async function loadReports() {
    try {
      const res = await api.researchReports()
      reports.value = res.reports || []
    } catch {
      reports.value = []
    }
  }

  async function loadUser() {
    if (!getUserToken()) {
      user.value = null
      ready.value = true
      return
    }
    try {
      await loadMeta()
      await loadReports()
    } catch {
      clearUserToken()
      user.value = null
    } finally {
      ready.value = true
    }
  }

  function selectSkill(id) {
    activeSkillId.value = id
  }
  function applyPreset(text) {
    draft.value = text
  }
  function setMode(m) {
    if (m !== 'site' && !meta.available.web) return
    mode.value = m
  }
  function newResearch() {
    if (running.value) return
    current.value = null
    draft.value = ''
    notice.value = ''
    noticeIsError.value = false
    sidebarOpen.value = false
  }

  async function openReport(id) {
    if (running.value) return
    notice.value = ''
    noticeIsError.value = false
    try {
      const res = await api.researchReport(id)
      if (res.report) {
        current.value = toCurrent(res.report)
        current.value.stepsOpen = false
      }
      sidebarOpen.value = false
    } catch (e) {
      noticeIsError.value = true
      notice.value = e.message || '加载报告失败'
    }
  }

  async function removeReport(id) {
    if (!window.confirm('确定删除这份报告？')) return
    try {
      await api.researchDeleteReport(id)
      if (current.value && current.value.id === id) current.value = null
      await loadReports()
    } catch (e) {
      noticeIsError.value = true
      notice.value = e.message || '删除失败'
    }
  }

  function stop() {
    if (abortCtrl) {
      abortCtrl.abort()
      abortCtrl = null
    }
  }

  function applyPartial(cur, partial) {
    cur.id = partial.id || cur.id
    cur.title = partial.title || cur.title
    cur.status = partial.status || 'stopped'
    cur.content = partial.content_md || cur.content
    cur.sources = partial.sources || []
    cur.tool_trace = partial.tool_trace || []
    cur.agentSteps = normalizeHistorySteps(cur.tool_trace)
    cur.steps = partial.steps || cur.steps
    cur.cost_cents = partial.cost_cents || 0
    cur.truncated = !!partial.truncated
  }

  async function start() {
    const text = draft.value.trim()
    if (!text || running.value || !user.value) return
    notice.value = ''
    noticeIsError.value = false
    running.value = true
    const skill = activeSkillId.value
    const runMode = mode.value
    const cur = reactive({
      id: null,
      title: text.slice(0, 40),
      query: text,
      skill,
      mode: runMode,
      status: 'running',
      content: '',
      sources: [],
      tool_trace: [],
      agentSteps: [],
      steps: 0,
      cost_cents: 0,
      truncated: false,
      degraded: false,
      degradedNotice: '',
      streaming: true,
      stepsOpen: true,
      stepsPinned: false,
      thinking: ''
    })
    current.value = cur
    abortCtrl = new AbortController()
    try {
      const res = await api.researchRunStream(
        { query: text, skill, mode: runMode },
        {
          signal: abortCtrl.signal,
          onEvent: (ev) => {
            if (ev.type === 'meta') {
              if (ev.runId) cur.id = ev.runId
              if (ev.skill) cur.skill = ev.skill
              if (ev.mode) cur.mode = ev.mode
              if (ev.degraded) {
                cur.degraded = true
                cur.degradedNotice = ev.notice || '未配置搜索服务，已改用站内检索'
              }
            } else if (ev.type === 'thinking' && ev.content) {
              cur.thinking += ev.content
            } else if (ev.type === 'delta' && ev.content) {
              if (!cur.content && !cur.stepsPinned) cur.stepsOpen = false
              cur.content += ev.content
            } else if (ev.type === 'tool_call' && Array.isArray(ev.calls)) {
              for (const call of ev.calls) {
                cur.agentSteps.push({
                  id: call.id || `step-${cur.agentSteps.length}`,
                  step: ev.step || null,
                  name: call.name || 'tool',
                  args: call.arguments || {},
                  status: 'running',
                  ms: null,
                  count: null,
                  error: ''
                })
              }
              cur.steps = Math.max(cur.steps, ev.step || 0)
              if (!cur.stepsPinned) cur.stepsOpen = true
            } else if (ev.type === 'tool_result' && Array.isArray(ev.results)) {
              for (const r of ev.results) {
                const step =
                  cur.agentSteps.find((s) => s.id === r.id) ||
                  cur.agentSteps.find((s) => s.name === r.name && s.status === 'running')
                if (!step) continue
                const out = r.result || {}
                step.status = out.ok === false ? 'err' : 'ok'
                step.ms = typeof r.ms === 'number' ? r.ms : null
                step.count = typeof out.count === 'number' ? out.count : null
                step.error = out.error || ''
              }
            }
          }
        }
      )
      if (res.report) {
        const report = res.report
        cur.id = report.id
        cur.title = report.title || cur.title
        cur.status = report.status
        cur.content = report.content_md || cur.content
        cur.sources = report.sources || []
        cur.tool_trace = report.tool_trace || []
        cur.agentSteps = normalizeHistorySteps(cur.tool_trace)
        cur.steps = report.steps || cur.steps
        cur.cost_cents = report.cost_cents || 0
        cur.truncated = !!report.truncated
      }
      if (res.user) user.value = res.user
      if (res.charged_cents != null) {
        notice.value = `已扣费 ¥${(res.charged_cents / 100).toFixed(2)}`
      }
      await loadReports()
    } catch (e) {
      const partial = e?.data?.report
      if (partial) applyPartial(cur, partial)
      if (e?.name === 'AbortError') {
        noticeIsError.value = false
        notice.value = '已停止生成，保留已生成的部分内容'
        cur.status = 'stopped'
      } else {
        noticeIsError.value = true
        notice.value = e?.message || '研究失败'
        const code = e?.data?.code
        if (code === 'INSUFFICIENT_BALANCE') {
          notice.value = '余额不足：请联系站长或管理员加额后再试（暂无在线付款）'
        }
        if (code === 'DEEPSEEK_NOT_CONFIGURED') {
          notice.value = '服务端尚未配置 DEEPSEEK_API_KEY（见 server/.env）'
        }
        if (!partial) cur.status = 'error'
      }
      try {
        await loadReports()
      } catch {
        /* ignore */
      }
    } finally {
      cur.streaming = false
      if (!cur.stepsPinned) cur.stepsOpen = false
      abortCtrl = null
      running.value = false
    }
  }

  async function rerun() {
    const c = current.value
    if (!c || running.value) return
    draft.value = c.query
    activeSkillId.value = c.skill || 'free'
    mode.value = c.mode !== 'site' && meta.available.web ? c.mode : 'site'
    current.value = null
    notice.value = ''
    await start()
  }

  async function exportReport(format) {
    if (!current.value || !current.value.id) return
    if (format === 'pdf') {
      window.print()
      return
    }
    try {
      const { blob, filename } = await api.researchExport(current.value.id, format)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      noticeIsError.value = true
      notice.value = e.message || '导出失败'
    }
  }

  function toggleSteps(m) {
    m.stepsPinned = true
    m.stepsOpen = !m.stepsOpen
  }

  if (authTick) {
    watch(authTick, () => {
      loadUser()
    })
  }

  return {
    ready,
    user,
    meta,
    reports,
    activeSkillId,
    activeSkill,
    presets,
    mode,
    draft,
    current,
    running,
    notice,
    noticeIsError,
    sidebarOpen,
    skills,
    skillName,
    modeLabel,
    statusLabel,
    formatTime,
    sourceHref,
    loadUser,
    selectSkill,
    applyPreset,
    setMode,
    newResearch,
    openReport,
    removeReport,
    start,
    stop,
    rerun,
    exportReport,
    toggleSteps,
    argsText,
    resultText,
    stepsLabel,
    stepIndexLabel
  }
}
