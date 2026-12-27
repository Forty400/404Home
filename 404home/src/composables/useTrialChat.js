import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { api, clearUserToken, getUserToken } from '@/api'
import {
  normalizeHistorySteps,
  argsText,
  resultText,
  stepsLabel,
  stepIndexLabel
} from '@/utils/agentTrace'

/**
 * Trial page: user session, chat history, send/charge UI state.
 * Billing rules stay on the server; this only drives the /trial UI.
 */
export function useTrialChat({ authTick } = {}) {
  const user = ref(null)
  const ready = ref(false)
  const draft = ref('')
  const messages = ref([])
  const sessions = ref([])
  const sending = ref(false)
  const notice = ref('')
  const noticeIsError = ref(false)
  const listEl = ref(null)
  // Auto-follow the stream unless the reader scrolled up themselves.
  const autoFollow = ref(true)
  const sessionId = ref(null)
  const modelHint = ref('桌面与手机浏览器可用')
  const sidebarOpen = ref(false)
  const loadingSession = ref(false)
  let abortCtrl = null

  const currentTitle = computed(() => {
    if (!sessionId.value) return '新对话'
    const s = sessions.value.find((x) => x.id === sessionId.value)
    return s?.title || '对话'
  })

  function formatTime(raw) {
    if (!raw) return ''
    const s = String(raw)
    if (s.length >= 16) return s.slice(5, 16).replace('-', '/')
    return s
  }

  /** Scroll the message list to the newest content.
   *  Without `force`, leave the position alone when the reader scrolled up
   *  (DeepSeek / Doubao behave the same during streaming).
   *  A growth-threshold check is NOT used for streaming: fast bursts (real DeepSeek
   *  sends several tokens per frame) would push content more than the threshold
   *  in one tick and permanently stop following. */
  async function scrollBottom(force = false) {
    await nextTick()
    const el = listEl.value
    if (!el) return
    if (force) autoFollow.value = true
    if (!force && !autoFollow.value) return
    el.scrollTop = el.scrollHeight
  }

  /** Track whether the reader is pinned to the bottom of the chat list. */
  function onListScroll() {
    const el = listEl.value
    if (!el) return
    autoFollow.value = el.scrollHeight - el.scrollTop - el.clientHeight <= 80
  }

  async function loadSessions() {
    try {
      const res = await api.chatSessions()
      sessions.value = res.sessions || []
    } catch {
      sessions.value = []
    }
  }

  async function openSession(id) {
    if (loadingSession.value || sending.value) return
    loadingSession.value = true
    notice.value = ''
    try {
      const res = await api.chatMessages(id)
      sessionId.value = id
      // Restore persisted thinking panel, tool labels and thinking duration on history loads.
      messages.value = (res.messages || [])
        .filter((m) => m.role !== 'system')
        .map((m) => {
          if (m.role !== 'assistant') return m
          return {
            ...m,
            streaming: false,
            thinking: m.reasoning || m.thinking || '',
            thinkingOpen: false,
            thinkingPinned: false,
            thinkingMs: Number(m.thinking_ms) || 0,
            tools: Array.isArray(m.tools) ? m.tools : [],
            agentSteps: normalizeHistorySteps(m.tool_trace),
            stepsOpen: false,
            stepsPinned: false
          }
        })
      sidebarOpen.value = false
      await scrollBottom(true)
    } catch (e) {
      noticeIsError.value = true
      notice.value = e.message || '加载会话失败'
    } finally {
      loadingSession.value = false
    }
  }

  function startNewChat() {
    sessionId.value = null
    messages.value = []
    notice.value = ''
    noticeIsError.value = false
    sidebarOpen.value = false
    draft.value = ''
  }

  async function removeSession(id) {
    if (!window.confirm('确定删除该会话？')) return
    try {
      await api.chatDeleteSession(id)
      if (sessionId.value === id) startNewChat()
      await loadSessions()
    } catch (e) {
      noticeIsError.value = true
      notice.value = e.message || '删除失败'
    }
  }

  async function loadUser() {
    if (!getUserToken()) {
      user.value = null
      ready.value = true
      return
    }
    try {
      const res = await api.userMe()
      user.value = res.user
      try {
        const st = await api.chatStatus()
        if (st.configured) {
          const provider = st.provider ? `${st.provider} · ` : ''
          modelHint.value = `模型 ${provider}${st.model} · 流式 · 思考链 · 支持工具调用 · 记录已存服务器`
        } else {
          modelHint.value = '服务端尚未配置 DEEPSEEK_API_KEY'
        }
      } catch {
        /* ignore */
      }
      await loadSessions()
      if (sessions.value.length) {
        await openSession(sessions.value[0].id)
      }
    } catch {
      clearUserToken()
      user.value = null
    } finally {
      ready.value = true
      // The chat DOM only mounts after `ready` flips, so the initial history
      // scroll must wait for that render (openSession ran while listEl was null).
      if (messages.value.length) await scrollBottom(true)
    }
  }

  function stopGenerate() {
    if (abortCtrl) {
      abortCtrl.abort()
      abortCtrl = null
    }
  }

  function applyStreamError(e) {
    if (e?.name === 'AbortError') {
      noticeIsError.value = false
      notice.value = '已停止生成'
      return
    }
    noticeIsError.value = true
    notice.value = e.message || '发送失败'
    const code = e.data?.code
    if (code === 'DEEPSEEK_NOT_CONFIGURED' || code === 'LLM_NOT_CONFIGURED') {
      notice.value =
        'DEEPSEEK_NOT_CONFIGURED：服务端未配置 DEEPSEEK_API_KEY（见 server/.env），演示可说明「Key 仅服务端」'
    }
    if (code === 'INSUFFICIENT_BALANCE') {
      notice.value = '余额不足：请联系站长或管理员加额后再试（暂无在线付款）'
    }
  }

  async function send() {
    const text = draft.value.trim()
    if (!text || sending.value) return
    notice.value = ''
    noticeIsError.value = false
    messages.value.push({ role: 'user', content: text })
    // Must be reactive: streaming mutates this object from the SSE callback,
    // a raw object would never trigger re-renders until `sending` flips.
    const assistant = reactive({
      role: 'assistant',
      content: '',
      streaming: true,
      tools: [],
      agentSteps: [],
      stepsOpen: false,
      stepsPinned: false,
      thinking: '',
      thinkingOpen: false,
      thinkingMs: 0,
      thinkingStart: 0
    })
    messages.value.push(assistant)
    draft.value = ''
    sending.value = true
    abortCtrl = new AbortController()
    await scrollBottom(true)
    try {
      const res = await api.chatCompleteStream(
        {
          message: text,
          sessionId: sessionId.value
        },
        {
          signal: abortCtrl.signal,
          onEvent: (ev) => {
            if (ev.type === 'meta' && ev.sessionId) {
              sessionId.value = ev.sessionId
            }
            if (ev.type === 'thinking' && ev.content) {
              if (!assistant.thinking) {
                assistant.thinkingStart = Date.now()
                if (!assistant.thinkingPinned) assistant.thinkingOpen = true
              }
              assistant.thinking += ev.content
              scrollBottom()
              return
            }
            if (ev.type === 'delta' && ev.content) {
              // First answer token: freeze the thinking timer and collapse unless user pinned it.
              if (assistant.thinking && !assistant.thinkingMs) {
                assistant.thinkingMs = Math.max(1, Date.now() - (assistant.thinkingStart || Date.now()))
                if (!assistant.thinkingFolded) {
                  assistant.thinkingFolded = true
                  if (!assistant.thinkingPinned) assistant.thinkingOpen = false
                }
              }
              assistant.content += ev.content
              scrollBottom()
            }
            if (ev.type === 'tool_call' && Array.isArray(ev.calls)) {
              assistant.tools = assistant.tools || []
              assistant.agentSteps = assistant.agentSteps || []
              for (const call of ev.calls) {
                if (call.name && !assistant.tools.includes(call.name)) {
                  assistant.tools.push(call.name)
                }
                assistant.agentSteps.push({
                  id: call.id || `step-${assistant.agentSteps.length}`,
                  step: ev.step || null,
                  name: call.name || 'tool',
                  args: call.arguments || {},
                  status: 'running',
                  ms: null,
                  count: null,
                  error: ''
                })
              }
              if (!assistant.stepsPinned) assistant.stepsOpen = true
              scrollBottom()
              return
            }
            if (ev.type === 'tool_result' && Array.isArray(ev.results)) {
              assistant.agentSteps = assistant.agentSteps || []
              for (const r of ev.results) {
                const step =
                  assistant.agentSteps.find((s) => s.id === r.id) ||
                  assistant.agentSteps.find((s) => s.name === r.name && s.status === 'running')
                if (!step) continue
                const out = r.result || {}
                step.status = out.ok === false ? 'err' : 'ok'
                step.ms = typeof r.ms === 'number' ? r.ms : null
                step.count = typeof out.count === 'number' ? out.count : null
                step.error = out.error || ''
              }
              scrollBottom()
            }
          }
        }
      )
      sessionId.value = res.sessionId || sessionId.value
      if (res.message) {
        assistant.id = res.message.id
        assistant.content = res.message.content
        assistant.cost_cents = res.message.cost_cents
        // Server reply is authoritative (multi-step thinking is joined with blank lines there).
        if (res.message.reasoning) assistant.thinking = res.message.reasoning
        if (res.message.thinking_ms) assistant.thinkingMs = res.message.thinking_ms
        if (Array.isArray(res.message.tools) && res.message.tools.length) {
          assistant.tools = res.message.tools
        }
        // Server trace is authoritative (carries ms, ok/err, count for every step).
        if (Array.isArray(res.message.tool_trace) && res.message.tool_trace.length) {
          assistant.agentSteps = normalizeHistorySteps(res.message.tool_trace)
        }
      }
      assistant.streaming = false
      finishThinking(assistant)
      finishSteps(assistant)
      if (res.user) user.value = res.user
      if (res.charged_cents != null) {
        notice.value = `已扣费 ¥${(res.charged_cents / 100).toFixed(2)}`
      }
      await loadSessions()
    } catch (e) {
      assistant.streaming = false
      if (!assistant.content) {
        messages.value = messages.value.filter((m) => m !== assistant)
      }
      applyStreamError(e)
    } finally {
      assistant.streaming = false
      finishThinking(assistant)
      finishSteps(assistant)
      abortCtrl = null
      sending.value = false
      await scrollBottom()
    }
  }

  /** Collapse the trace once the turn ends unless the reader pinned it open. */
  function finishSteps(m) {
    if (!m.stepsPinned) m.stepsOpen = false
    for (const s of m.agentSteps || []) {
      if (s.status === 'running') s.status = 'ok'
    }
  }

  function toggleSteps(m) {
    m.stepsPinned = true
    m.stepsOpen = !m.stepsOpen
  }

  /** Freeze the thinking duration and auto-collapse the panel once generation stops. */
  function finishThinking(m) {
    if (!m.thinking) return
    if (!m.thinkingMs && m.thinkingStart) {
      m.thinkingMs = Math.max(1, Date.now() - m.thinkingStart)
    }
    if (!m.thinkingPinned) m.thinkingOpen = false
  }

  function toggleThinking(m) {
    m.thinkingPinned = true
    m.thinkingOpen = !m.thinkingOpen
  }

  /** Header label for the collapsible thinking panel (DeepSeek / Doubao style). */
  function thinkLabel(m) {
    if (m.streaming && !m.content) return '思考中…'
    if (m.thinkingMs) {
      // Bursts can arrive in one frame; never show a weird "0.0 秒".
      const sec = Math.max(0.1, m.thinkingMs / 1000)
      return `已深度思考（用时 ${sec.toFixed(1)} 秒）`
    }
    return '已深度思考'
  }

  onMounted(loadUser)
  if (authTick) {
    watch(authTick, () => {
      loadUser()
    })
  }

  return {
    user,
    ready,
    draft,
    messages,
    sessions,
    sending,
    notice,
    noticeIsError,
    listEl,
    onListScroll,
    sessionId,
    modelHint,
    sidebarOpen,
    currentTitle,
    formatTime,
    startNewChat,
    openSession,
    removeSession,
    send,
    stopGenerate,
    toggleThinking,
    thinkLabel,
    toggleSteps,
    stepsLabel,
    argsText,
    resultText,
    stepIndexLabel
  }
}
