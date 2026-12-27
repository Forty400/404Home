<template>
  <div class="page container">
    <div class="section-title">
      <h2>智能检索</h2>
      <p class="sub">用一句话描述需求，双路召回 + LLM 精排给出候选与推荐理由</p>
    </div>

    <SearchBar v-model="q" default-mode="smart" :show-hints="false" @submit="onSubmit" />

    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="error" class="error">{{ error }}</p>

    <div v-if="loading" class="skeleton-stack" style="margin-top: 18px" aria-busy="true">
      <div class="skeleton skeleton-card" />
      <div class="skeleton skeleton-card" />
    </div>

    <ul v-else-if="items.length" class="result-list">
      <li v-for="item in items" :key="item.tool.id" class="result-card">
        <div class="rank">#{{ item.rank }}</div>
        <div class="body">
          <div class="name-row">
            <ToolIcon class="result-icon" :tool="item.tool" />
            <RouterLink class="name" :to="`/tool/${item.tool.slug}`">{{ item.tool.name }}</RouterLink>
          </div>
          <p class="summary">{{ item.tool.summary }}</p>
          <p class="reason">{{ item.reason }}</p>
          <div class="actions">
            <RouterLink class="action" :to="`/tool/${item.tool.slug}`">查看详情</RouterLink>
            <a
              class="action"
              :href="item.tool.url"
              target="_blank"
              rel="noopener noreferrer"
            >官网 ↗</a>
          </div>
        </div>
        <div class="score">{{ Number(item.score).toFixed(3) }}</div>
      </li>
    </ul>

    <p v-if="!loading && searched && !items.length && !error" class="empty">
      没有命中，换个说法试试，或
      <RouterLink to="/search">按关键词搜</RouterLink>
    </p>
  </div>
</template>

<script>
import { onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { api } from '@/api'
import SearchBar from '@/components/SearchBar.vue'
import ToolIcon from '@/components/ToolIcon.vue'

const DEFAULT_QUERY = '适合做海报的免费 AI'

export default {
  name: 'SmartSearchView',
  components: { SearchBar, ToolIcon },
  setup() {
    const route = useRoute()
    const q = ref(String(route.query.q || '').trim() || DEFAULT_QUERY)
    const items = ref([])
    const loading = ref(false)
    const error = ref('')
    const notice = ref('')
    const searched = ref(false)

    async function run(term) {
      const query = String(term ?? q.value).trim()
      if (!query) return
      q.value = query
      error.value = ''
      notice.value = ''
      loading.value = true
      searched.value = true
      try {
        const res = await api.smartSearch({ q: query, rerank: true })
        items.value = res.items || []
        notice.value = (res.meta && res.meta.notice) || ''
      } catch (e) {
        items.value = []
        error.value = '智能检索暂时不可用，请稍后再试，或改用关键词搜索'
      } finally {
        loading.value = false
      }
    }

    function onSubmit(payload) {
      run(payload && payload.q)
    }

    watch(
      () => route.query.q,
      (v) => {
        const next = String(v || '').trim()
        if (next && next !== q.value) run(next)
      }
    )

    onMounted(() => run(q.value))

    return { q, items, notice, loading, error, searched, run, onSubmit }
  }
}
</script>

<style scoped>
.sub {
  margin: 6px 0 0;
  color: var(--ink-soft);
  font-size: 0.95rem;
}
.notice {
  margin-top: 14px;
  padding: 10px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, #f59e0b 12%, transparent);
  border: 1px solid color-mix(in srgb, #f59e0b 34%, transparent);
  color: #8a5a0b;
  font-size: 0.86rem;
  line-height: 1.6;
}
html[data-theme='dark'] .notice {
  color: #f5c36b;
}
.error {
  margin-top: 12px;
  color: #b91c1c;
}
.result-list {
  list-style: none;
  margin: 18px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.result-card {
  display: grid;
  grid-template-columns: 40px 1fr auto;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--bg-elevated);
}
.rank {
  font-family: var(--font-serif);
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--accent);
}
.name-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.result-icon {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  font-size: 12.5px;
  font-weight: 700;
  background: var(--accent-soft);
  color: var(--accent);
}
.name {
  font-weight: 600;
  color: var(--ink);
  text-decoration: none;
}
.name:hover {
  color: var(--accent);
}
.summary {
  margin: 4px 0 0;
  color: var(--ink-soft);
  font-size: 0.92rem;
}
.reason {
  margin: 8px 0 0;
  font-size: 0.9rem;
  color: var(--ink);
}
.score {
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
  font-size: 0.85rem;
}
.actions {
  display: flex;
  gap: 14px;
  margin-top: 8px;
}
.action {
  color: var(--accent);
  font-size: 0.86rem;
}
.action:hover {
  text-decoration: underline;
}
.empty {
  margin-top: 24px;
  color: var(--ink-soft);
  text-align: center;
}
@media (max-width: 640px) {
  .result-card {
    grid-template-columns: 32px 1fr;
  }
  .score {
    grid-column: 2;
  }
}
</style>
