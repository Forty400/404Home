<template>
  <div class="page container">
    <div class="section-title">
      <h2>搜索工具</h2>
    </div>
    <SearchBar v-model="q" default-mode="keyword" :show-hints="false" />
    <div class="guides">
      <p class="guide-label">试试：</p>
      <button
        v-for="hint in hints"
        :key="hint"
        type="button"
        class="hint-chip"
        @click="goHint(hint)"
      >
        {{ hint }}
      </button>
    </div>
    <div class="guides">
      <p class="guide-label">分类：</p>
      <RouterLink
        v-for="cat in categoryHints"
        :key="cat.slug"
        class="hint-chip link"
        :to="`/category/${cat.slug}`"
      >
        {{ cat.label }}
      </RouterLink>
    </div>

    <p class="hint" v-if="!loading && tools.length">
      {{ q ? `「${q}」找到 ${tools.length} 款工具` : `共 ${tools.length} 款工具，可按关键词或分类筛选` }}
    </p>

    <div v-if="loading" class="skeleton-stack" style="margin-top: 18px" aria-busy="true" aria-label="搜索中">
      <div class="skeleton skeleton-card" />
      <div class="skeleton skeleton-card" />
      <div class="skeleton skeleton-card" />
    </div>
    <template v-else>
      <div v-if="tools.length" class="tool-grid" style="margin-top: 18px">
        <ToolCard v-for="tool in tools" :key="tool.id" :tool="tool" />
      </div>

      <section v-else-if="smartItems.length" class="smart-fallback" aria-label="智能检索匹配结果">
        <p class="smart-note">
          {{ smartNotice || '关键词没有直接命中，以下是按你的需求匹配的工具' }}
        </p>
        <ul class="smart-list">
          <li v-for="item in smartItems" :key="item.tool.id" class="smart-card">
            <div class="smart-body">
              <div class="smart-head">
                <ToolIcon class="smart-icon" :tool="item.tool" />
                <RouterLink class="smart-name" :to="`/tool/${item.tool.slug}`">{{ item.tool.name }}</RouterLink>
              </div>
              <p class="smart-summary">{{ item.tool.summary }}</p>
              <p class="smart-reason">{{ item.reason }}</p>
            </div>
            <div class="smart-actions">
              <RouterLink class="smart-link" :to="`/tool/${item.tool.slug}`">查看详情</RouterLink>
              <a
                class="smart-link"
                :href="item.tool.url"
                target="_blank"
                rel="noopener noreferrer"
              >官网 ↗</a>
            </div>
          </li>
        </ul>
      </section>

      <div v-else class="empty-box">
        <p class="empty">{{ q ? '没有找到相关工具' : '暂无可展示的工具' }}</p>
        <p v-if="q" class="scope-note">搜索仅覆盖 AI 工具，不含文章正文。</p>
        <div v-if="relatedPosts.length" class="related-posts">
          <p class="guide-label">相关文章：</p>
          <RouterLink
            v-for="post in relatedPosts"
            :key="post.id"
            class="post-link"
            :to="postLink(post)"
          >
            {{ post.title }}
          </RouterLink>
        </div>
        <div v-if="q" class="guides center">
          <button
            v-for="hint in hints"
            :key="'e-' + hint"
            type="button"
            class="hint-chip"
            @click="goHint(hint)"
          >
            {{ hint }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<script>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '@/api'
import SearchBar from '@/components/SearchBar.vue'
import ToolCard from '@/components/ToolCard.vue'
import ToolIcon from '@/components/ToolIcon.vue'
import { listPhase } from '@/utils/listPhase'
import { matchPostsByQuery } from '@/utils/matchPostsByQuery'
import { SEARCH_CATEGORY_HINTS, SEARCH_HINTS } from '@/utils/searchHints'

export default {
  name: 'SearchView',
  components: { SearchBar, ToolCard, ToolIcon },
  setup() {
    const route = useRoute()
    const router = useRouter()
    const q = ref('')
    const tools = ref([])
    const smartItems = ref([])
    const smartNotice = ref('')
    const relatedPosts = ref([])
    const loading = ref(false)
    const hints = SEARCH_HINTS
    const categoryHints = SEARCH_CATEGORY_HINTS
    const phase = computed(() => listPhase(loading.value, tools.value.length))
    let seq = 0

    function goHint(word) {
      router.push({ name: 'search', query: { q: word } })
    }

    function postLink(post) {
      return post.type === 'tutorial' ? `/tutorials/${post.id}` : `/news/${post.id}`
    }

    async function load() {
      const mySeq = ++seq
      q.value = String(route.query.q || '')
      relatedPosts.value = []
      smartItems.value = []
      smartNotice.value = ''
      loading.value = true
      try {
        // 无关键词时展示全部工具，作为「全部工具」目录页
        const res = await api.getTools(
          q.value ? { q: q.value, pageSize: 100 } : { pageSize: 200 }
        )
        if (mySeq !== seq) return
        tools.value = res.items || []
        if (q.value && !tools.value.length) {
          // 关键词没命中：用智能检索按整句需求兜底，失败则退回空态引导
          const [smart, posts] = await Promise.all([
            api.smartSearch({ q: q.value, rerank: true }).catch(() => null),
            api.getPosts().catch(() => [])
          ])
          if (mySeq !== seq) return
          const items = smart && Array.isArray(smart.items) ? smart.items : []
          if (items.length) {
            smartItems.value = items
            smartNotice.value = (smart.meta && smart.meta.notice) || ''
          } else {
            relatedPosts.value = matchPostsByQuery(posts, q.value, 5)
          }
        }
      } catch {
        if (mySeq !== seq) return
        tools.value = []
        smartItems.value = []
        relatedPosts.value = []
      } finally {
        if (mySeq === seq) loading.value = false
      }
    }

    onMounted(load)
    watch(() => route.query.q, load)

    return {
      q,
      tools,
      smartItems,
      smartNotice,
      relatedPosts,
      loading,
      phase,
      hints,
      categoryHints,
      goHint,
      postLink
    }
  }
}
</script>

<style scoped>
.hint {
  margin: 14px 0 0;
  color: var(--ink-soft);
}
.guides {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.guides.center {
  justify-content: center;
  margin-top: 10px;
}
.guide-label {
  margin: 0;
  color: var(--ink-soft);
  font-size: 0.85rem;
}
.hint-chip {
  border: 1px solid var(--line);
  background: var(--bg-elevated);
  color: var(--ink-soft);
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 0.82rem;
  cursor: pointer;
  text-decoration: none;
}
.hint-chip:hover,
.hint-chip.link.router-link-active {
  border-color: var(--accent);
  color: var(--accent);
}
.empty-box {
  margin-top: 22px;
  text-align: center;
}
.smart-fallback {
  margin-top: 18px;
}
.smart-note {
  margin: 0 0 12px;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 0.88rem;
}
.smart-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 12px;
}
.smart-card {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 14px;
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--bg-elevated);
}
.smart-body {
  min-width: 0;
}
.smart-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.smart-icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 700;
  background: var(--accent-soft);
  color: var(--accent);
}
.smart-name {
  font-weight: 650;
  color: var(--ink);
}
.smart-name:hover {
  color: var(--accent);
}
.smart-summary {
  margin: 4px 0 0;
  color: var(--ink-soft);
  font-size: 0.9rem;
  line-height: 1.5;
}
.smart-reason {
  margin: 6px 0 0;
  color: var(--ink);
  font-size: 0.85rem;
}
.smart-actions {
  flex: 0 0 auto;
  display: grid;
  gap: 8px;
  justify-items: end;
}
.smart-link {
  color: var(--accent);
  font-size: 0.86rem;
  white-space: nowrap;
}
.smart-link:hover {
  text-decoration: underline;
}
.scope-note {
  margin: 8px 0 0;
  color: var(--ink-soft);
  font-size: 0.85rem;
}
.related-posts {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
  text-align: left;
}
.post-link {
  color: var(--accent);
  text-decoration: none;
  font-size: 0.95rem;
  line-height: 1.4;
}
.post-link:hover {
  text-decoration: underline;
}
@media (max-width: 640px) {
  .smart-card {
    flex-direction: column;
  }
  .smart-actions {
    display: flex;
    gap: 16px;
    justify-items: start;
  }
}
</style>
