<template>
  <div class="page home-page">
    <section class="hero">
      <div class="container hero-in">
        <span class="eyebrow">
          <i class="eyebrow-dot" aria-hidden="true"></i>AI 工具导航 · 实战教程 · 一句话找工具
        </span>
        <h1>找对 <em>AI</em> 工具，<br />少走弯路。</h1>
        <p class="lead">
          不用先想好关键词。用一句话说说你要做的事，智能检索给出候选工具，并告诉你为什么推荐它。
        </p>
        <SearchBar :note="smartNote" default-mode="smart" />

        <div class="quick">
          <div class="quick-hd">
            <b>常用工具</b>
            <span class="quick-links">
              <RouterLink to="/trial">DeepSeek 试用 →</RouterLink>
              <RouterLink to="/search">{{ allToolsText }}</RouterLink>
            </span>
          </div>
          <ul v-if="loading" class="quick-row" aria-busy="true" aria-label="加载常用工具">
            <li v-for="n in 6" :key="n">
              <span class="qtool qtool-skeleton">
                <span class="skeleton qico qico-skeleton" />
                <span class="skeleton skeleton-line w60 qt-line" />
              </span>
            </li>
          </ul>
          <ul v-else-if="commonTools.length" class="quick-row">
            <li v-for="(tool, index) in commonTools" :key="tool.id">
              <RouterLink class="qtool" :to="`/tool/${tool.slug}`">
                <ToolIcon class="qico" :class="`c${(index % 6) + 1}`" :tool="tool" />
                <span class="qt">
                  <b>{{ tool.name }}</b>
                  <i>{{ categoryText(tool) }}</i>
                </span>
              </RouterLink>
            </li>
          </ul>
          <p v-else class="quick-empty">暂无常用工具</p>
        </div>
      </div>
    </section>

    <main class="container home-grid">
      <section class="feed" aria-label="热门文章">
        <div class="feed-head">
          <div class="feed-title">
            <span class="over">CONTENT</span>
            <h2>{{ feedTitle }}</h2>
          </div>
          <div class="topic-tabs" role="tablist" aria-label="筛选文章">
            <button
              v-for="tab in topicTabs"
              :key="tab.value"
              type="button"
              role="tab"
              class="topic-tab"
              :class="{ active: topic === tab.value }"
              :aria-selected="topic === tab.value ? 'true' : 'false'"
              @click="topic = tab.value"
            >
              {{ tab.label }}
            </button>
          </div>
        </div>

        <div class="feed-first">
          <div v-if="loading" class="skeleton skeleton-feature" aria-busy="true" aria-label="加载文章" />
          <ArticleCard v-else-if="firstPost" :post="firstPost" variant="featured" />
          <p v-else-if="feedPhase === 'empty'" class="empty">该分类暂无文章</p>
        </div>

        <div
          v-if="loading"
          class="skeleton-stack article-list-skeleton"
          aria-busy="true"
          aria-label="加载文章"
        >
          <div class="skeleton skeleton-row" />
          <div class="skeleton skeleton-row" />
          <div class="skeleton skeleton-row" />
        </div>
        <div v-else-if="restPosts.length" class="article-list">
          <ArticleCard v-for="post in restPosts" :key="post.id" :post="post" variant="compact" />
        </div>
      </section>

      <aside class="rail">
        <section class="rail-card" aria-label="精选热榜">
          <h3>精选热榜</h3>
          <ol v-if="!loading && featuredRank.length" class="rank-list">
            <li v-for="(post, index) in featuredRank" :key="post.id">
              <span class="rk" :class="{ top: index < 3 }">{{ index + 1 }}</span>
              <RouterLink :to="detailPath(post)">{{ post.title }}</RouterLink>
            </li>
          </ol>
          <p v-else-if="loading" class="rail-empty">加载中…</p>
          <p v-else class="rail-empty">暂无精选</p>
        </section>

        <section class="rail-card" aria-label="按场景找工具">
          <h3>按场景找工具</h3>
          <div v-if="loading" class="cat-grid" aria-busy="true" aria-label="加载分类">
            <span v-for="n in 8" :key="n" class="skeleton cat-skeleton" />
          </div>
          <template v-else-if="orderedCategories.length">
            <div class="cat-grid">
              <RouterLink
                v-for="cat in visibleCategories"
                :key="cat.id"
                class="cat-chip"
                :to="`/category/${cat.slug}`"
              >
                {{ shortName(cat.name) }}
              </RouterLink>
            </div>
            <button
              v-if="orderedCategories.length > CAT_COLLAPSED"
              type="button"
              class="cat-toggle"
              :aria-expanded="catsExpanded ? 'true' : 'false'"
              @click="catsExpanded = !catsExpanded"
            >
              {{ catsExpanded ? '收起' : `全部 ${orderedCategories.length} 个分类` }}
              <span class="chev" :class="{ open: catsExpanded }" aria-hidden="true" />
            </button>
          </template>
          <p v-else class="rail-empty">暂无分类</p>
        </section>
      </aside>
    </main>
  </div>
</template>

<script>
import { computed, onMounted, ref } from 'vue'
import { api } from '@/api'
import SearchBar from '@/components/SearchBar.vue'
import ArticleCard from '@/components/ArticleCard.vue'
import ToolIcon from '@/components/ToolIcon.vue'
import { listPhase } from '@/utils/listPhase'
import { pickFeaturedRank } from '@/utils/pickFeaturedRank'
import { pickCommonTools } from '@/utils/pickCommonTools'
import { orderCategories, shortCategoryName } from '@/utils/categoryDisplay'

const TOPIC_TABS = [
  { value: '', label: '全部' },
  { value: 'plugin', label: 'AI 插件' },
  { value: 'dev', label: 'AI 开发' },
  { value: 'method', label: 'AI 方法论' },
  { value: 'news', label: 'AI 新闻' }
]
const COMMON_TOOL_COUNT = 6
const CAT_COLLAPSED = 10

export default {
  name: 'HomeView',
  components: { SearchBar, ArticleCard, ToolIcon },
  setup() {
    const topic = ref('')
    const allPosts = ref([])
    const allTools = ref([])
    const toolTotal = ref(0)
    const categories = ref([])
    const catsExpanded = ref(false)
    const loading = ref(true)
    const topicTabs = TOPIC_TABS

    const feed = computed(() => {
      if (!topic.value) return allPosts.value
      return allPosts.value.filter((p) => p.topic === topic.value)
    })

    const feedTitle = computed(() => {
      const tab = TOPIC_TABS.find((t) => t.value === topic.value)
      return tab && tab.value ? tab.label : '热门文章'
    })

    const firstPost = computed(() => feed.value[0] || null)
    const restPosts = computed(() => feed.value.slice(1))
    const commonTools = computed(() => pickCommonTools(allTools.value, COMMON_TOOL_COUNT))

    const featuredRank = computed(() =>
      pickFeaturedRank(allPosts.value, {
        excludeIds: feed.value.slice(0, 6).map((p) => p.id),
        limit: 5
      })
    )

    const orderedCategories = computed(() => orderCategories(categories.value))
    const visibleCategories = computed(() =>
      catsExpanded.value ? orderedCategories.value : orderedCategories.value.slice(0, CAT_COLLAPSED)
    )

    const smartNote = computed(() =>
      toolTotal.value
        ? `已收录 ${toolTotal.value} 款工具 · 每条结果附推荐理由`
        : '每条结果附推荐理由'
    )
    const allToolsText = computed(() =>
      toolTotal.value ? `全部 ${toolTotal.value} 款 →` : '全部工具 →'
    )

    const feedPhase = computed(() => listPhase(loading.value, feed.value.length))

    function detailPath(post) {
      return post.type === 'tutorial' ? `/tutorials/${post.id}` : `/news/${post.id}`
    }

    function categoryText(tool) {
      return shortCategoryName(tool.category_name) || 'AI 工具'
    }

    const shortName = shortCategoryName

    onMounted(async () => {
      loading.value = true
      try {
        const [posts, toolsRes, cats] = await Promise.all([
          api.getPosts({}),
          api.getTools({ pageSize: 100 }),
          api.getCategories().catch(() => [])
        ])
        allPosts.value = Array.isArray(posts) ? posts : []
        allTools.value = (toolsRes && toolsRes.items) || []
        toolTotal.value = (toolsRes && toolsRes.total) || allTools.value.length
        categories.value = Array.isArray(cats) ? cats : []
      } catch (e) {
        console.error(e)
        allPosts.value = []
        allTools.value = []
        toolTotal.value = 0
        categories.value = []
      } finally {
        loading.value = false
      }
    })

    return {
      CAT_COLLAPSED,
      topic,
      topicTabs,
      feedTitle,
      firstPost,
      restPosts,
      commonTools,
      featuredRank,
      orderedCategories,
      visibleCategories,
      catsExpanded,
      smartNote,
      allToolsText,
      loading,
      feedPhase,
      detailPath,
      categoryText,
      shortName
    }
  }
}
</script>

<style scoped>
.home-page {
  padding-top: 0;
  padding-bottom: 64px;
}

/* ---------- 首屏 ---------- */
.hero {
  position: relative;
  padding: 44px 0 30px;
  background:
    radial-gradient(720px 340px at 12% -20%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 65%),
    radial-gradient(560px 300px at 88% 0%, color-mix(in srgb, #7b5cfa 10%, transparent), transparent 60%);
}

.hero::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: radial-gradient(color-mix(in srgb, var(--ink) 10%, transparent) 1px, transparent 1px);
  background-size: 22px 22px;
  -webkit-mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.6), transparent 72%);
  mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.6), transparent 72%);
  pointer-events: none;
}

.hero-in {
  position: relative;
  z-index: 1;
}

.eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: var(--ink-soft);
  background: color-mix(in srgb, var(--bg-elevated) 72%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 20%, transparent);
}

.eyebrow-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
}

h1 {
  margin: 16px 0 10px;
  font-size: clamp(1.9rem, 4vw, 2.875rem);
  line-height: 1.14;
  letter-spacing: -0.025em;
  font-weight: 700;
}

h1 em {
  margin: 0 3px;
  font-family: var(--font-serif);
  font-style: italic;
  font-weight: 600;
  font-size: 1.05em;
  letter-spacing: -0.01em;
  color: var(--accent);
}

.lead {
  margin: 0 0 22px;
  max-width: 520px;
  font-size: 0.94rem;
  color: var(--ink-soft);
  line-height: 1.7;
}

/* ---------- 常用工具 ---------- */
.quick {
  margin-top: 26px;
}

.quick-hd {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 10px;
}

.quick-hd b {
  font-size: 13px;
  font-weight: 700;
}

.quick-links {
  margin-left: auto;
  display: inline-flex;
  align-items: baseline;
  gap: 14px;
  font-size: 12.5px;
  color: var(--accent);
}

.quick-row {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;
}

.qtool {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  padding: 9px 10px;
  border-radius: 13px;
  background: color-mix(in srgb, var(--bg-elevated) 80%, transparent);
  border: 1px solid var(--line);
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}

.qtool:hover {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
  background: var(--bg-elevated);
  box-shadow: 0 10px 22px -14px rgba(15, 23, 42, 0.3);
}

.qico {
  flex: 0 0 32px;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  font-size: 12.5px;
  font-weight: 700;
  background: color-mix(in srgb, var(--tone) 16%, transparent);
  color: var(--tone);
  overflow: hidden;
}

.qico.c1 {
  --tone: #2563eb;
}
.qico.c2 {
  --tone: #0e7c99;
}
.qico.c3 {
  --tone: #c2610c;
}
.qico.c4 {
  --tone: #5b4be0;
}
.qico.c5 {
  --tone: #0b7c6f;
}
.qico.c6 {
  --tone: #475069;
}

.qt {
  display: grid;
  min-width: 0;
}

.qt b {
  font-size: 12.5px;
  font-weight: 650;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.qt i {
  font-style: normal;
  font-size: 11px;
  color: var(--ink-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.qtool-skeleton {
  pointer-events: none;
}

.qico-skeleton {
  border-radius: 9px;
}

.qt-line {
  flex: 1;
}

.quick-empty {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-soft);
}

/* ---------- 主体两栏 ---------- */
.home-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 272px;
  gap: 30px;
  align-items: start;
  padding-top: 34px;
}

.feed {
  min-width: 0;
}

.feed-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 16px;
}

.over {
  display: block;
  margin-bottom: 3px;
  font-family: var(--font-serif);
  font-size: 11px;
  letter-spacing: 0.18em;
  color: var(--accent);
}

.feed-title h2 {
  margin: 0;
  font-size: 21px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.topic-tabs {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--ink) 5%, var(--bg-elevated));
}

.topic-tab {
  border: 0;
  background: none;
  font-family: inherit;
  padding: 6px 12px;
  border-radius: 9px;
  font-size: 12.5px;
  color: var(--ink-soft);
  white-space: nowrap;
  cursor: pointer;
}

.topic-tab:hover {
  color: var(--ink);
}

.topic-tab.active {
  background: var(--bg-elevated);
  color: var(--ink);
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12);
}

.skeleton-feature {
  height: 232px;
  border-radius: 20px;
}

.article-list-skeleton {
  margin-top: 14px;
}

.skeleton-row {
  height: 97px;
  border-radius: 16px;
}

.article-list {
  margin-top: 14px;
  padding: 4px 16px;
  background: var(--bg-elevated);
  border: 1px solid var(--line);
  border-radius: 20px;
}

/* ---------- 右栏 ---------- */
.rail {
  display: grid;
  gap: 16px;
  align-content: start;
  position: sticky;
  top: 78px;
}

.rail-card {
  padding: 16px 16px 14px;
  border-radius: 18px;
  background: color-mix(in srgb, var(--bg-elevated) 84%, transparent);
  border: 1px solid var(--line);
}

.rail-card h3 {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 12px;
  font-size: 13.5px;
  font-weight: 700;
}

.rail-card h3::before {
  content: '';
  width: 3px;
  height: 13px;
  border-radius: 2px;
  background: var(--accent);
}

.rank-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 11px;
}

.rank-list li {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: 8px;
  font-size: 13px;
  line-height: 1.45;
}

.rk {
  font-family: var(--font-serif);
  font-size: 14px;
  font-weight: 700;
  color: color-mix(in srgb, var(--ink-soft) 60%, transparent);
  font-variant-numeric: tabular-nums;
}

.rk.top {
  color: var(--hot);
}

.rank-list a:hover {
  color: var(--accent);
}

.rail-empty {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-soft);
}

.cat-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
}

.cat-chip {
  padding: 7px 10px;
  border-radius: 9px;
  font-size: 12.5px;
  color: var(--ink-soft);
  background: color-mix(in srgb, var(--ink) 4%, var(--bg-elevated));
  transition: color 0.15s ease, background 0.15s ease;
}

.cat-chip:hover {
  color: var(--accent);
  background: var(--accent-soft);
}

.cat-skeleton {
  height: 32px;
  border-radius: 9px;
}

.cat-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 10px;
  padding: 0;
  border: 0;
  background: none;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--accent);
  cursor: pointer;
}

.chev {
  width: 0;
  height: 0;
  border-left: 4px solid transparent;
  border-right: 4px solid transparent;
  border-top: 5px solid currentColor;
  transition: transform 0.18s ease;
}

.chev.open {
  transform: rotate(180deg);
}

@media (max-width: 960px) {
  .home-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
    padding-top: 22px;
  }

  .rail {
    position: static;
  }

  .quick-row {
    display: flex;
    gap: 8px;
    margin: 0 -16px;
    padding: 2px 16px 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .quick-row::-webkit-scrollbar {
    display: none;
  }

  .quick-row li {
    flex: 0 0 auto;
    width: 140px;
  }

  .feed-head {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .topic-tabs {
    overflow-x: auto;
    scrollbar-width: none;
  }

  .topic-tabs::-webkit-scrollbar {
    display: none;
  }

  .topic-tab {
    flex: 0 0 auto;
  }
}

@media (max-width: 768px) {
  .quick-row {
    margin: 0 -12px;
    padding: 2px 12px 6px;
  }
}

@media (max-width: 640px) {
  .hero {
    padding: 22px 0 18px;
  }

  .eyebrow {
    padding: 4px 10px;
    font-size: 11px;
  }

  h1 {
    margin: 12px 0 8px;
    font-size: 30px;
  }

  .lead {
    margin-bottom: 16px;
    font-size: 0.82rem;
  }

  .quick {
    margin-top: 18px;
  }

  .article-list {
    padding: 2px 12px;
    border-radius: 18px;
  }
}
</style>
