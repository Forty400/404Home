<template>
  <RouterLink class="article-card" :class="`is-${variant}`" :to="detailTo">
    <PostCover class="cover" :post="post" :size="variant === 'featured' ? 'lg' : 'sm'" />
    <div class="body">
      <div class="meta">
        <span class="tag" :data-t="topic">{{ topicLabel }}</span>
        <span class="dot" aria-hidden="true">·</span>
        <span>{{ typeLabel }}</span>
        <template v-if="variant === 'featured' && dateText">
          <span class="dot" aria-hidden="true">·</span>
          <span>{{ dateText }}</span>
        </template>
      </div>
      <h3 v-if="variant === 'featured'" class="title">{{ post.title }}</h3>
      <h4 v-else class="title">{{ post.title }}</h4>
      <p class="summary">{{ post.summary }}</p>
      <div v-if="variant === 'featured'" class="foot">
        <span v-if="post.source_name" class="src">出处：{{ post.source_name }}</span>
        <span class="read">阅读全文 <span class="arr" aria-hidden="true">→</span></span>
      </div>
    </div>
  </RouterLink>
</template>

<script>
import { computed } from 'vue'
import PostCover from '@/components/PostCover.vue'
import { formatMonthDay } from '@/utils/formatRelativeTime'
import { coverTopicOf } from '@/utils/postCover'

const TOPIC_LABELS = {
  plugin: 'AI 插件',
  dev: 'AI 开发',
  method: 'AI 方法论',
  news: 'AI 新闻'
}

export default {
  name: 'ArticleCard',
  components: { PostCover },
  props: {
    post: { type: Object, required: true },
    /** featured = 首篇大卡；compact = 列表行 */
    variant: {
      type: String,
      default: 'compact',
      validator: (v) => ['featured', 'compact'].includes(v)
    }
  },
  setup(props) {
    const topic = computed(() => coverTopicOf(props.post))
    const topicLabel = computed(() => TOPIC_LABELS[props.post.topic] || '资讯')
    const typeLabel = computed(() => (props.post.type === 'tutorial' ? '教程' : '资讯'))
    const dateText = computed(() => formatMonthDay(props.post.created_at))
    const detailTo = computed(() =>
      props.post.type === 'tutorial' ? `/tutorials/${props.post.id}` : `/news/${props.post.id}`
    )
    return { topic, topicLabel, typeLabel, dateText, detailTo }
  }
}
</script>

<style scoped>
.article-card {
  display: grid;
  align-items: center;
  color: inherit;
  text-decoration: none;
  transition: border-color 0.15s ease, background 0.15s ease;
}

/* ---------- 首篇大卡 ---------- */
.article-card.is-featured {
  grid-template-columns: 300px minmax(0, 1fr);
  gap: 20px;
  padding: 14px;
  background: var(--bg-elevated);
  border: 1px solid var(--line);
  border-radius: 20px;
  box-shadow: 0 18px 44px -30px rgba(15, 23, 42, 0.4);
}

.article-card.is-featured:hover {
  border-color: color-mix(in srgb, var(--accent) 40%, var(--line));
}

.is-featured .cover {
  width: 100%;
  aspect-ratio: 16 / 11;
  border-radius: 14px;
}

.is-featured .body {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 4px 6px 4px 0;
}

.is-featured .title {
  margin: 0 0 8px;
  font-size: 1.375rem;
  line-height: 1.32;
  font-weight: 700;
  letter-spacing: -0.015em;
}

.is-featured .summary {
  margin: 0;
  font-size: 0.875rem;
  color: var(--ink-soft);
  line-height: 1.65;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.is-featured .foot {
  margin-top: auto;
  padding-top: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.78rem;
  color: var(--ink-soft);
}

.read {
  color: var(--accent);
  font-weight: 650;
  font-size: 0.86rem;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.arr {
  transition: transform 0.15s ease;
}

.is-featured:hover .arr {
  transform: translateX(3px);
}

/* ---------- 列表行 ---------- */
.article-card.is-compact {
  grid-template-columns: 104px minmax(0, 1fr);
  gap: 14px;
  padding: 13px 0;
  border-bottom: 1px solid var(--line);
}

.article-card.is-compact:last-child {
  border-bottom: 0;
}

.is-compact .cover {
  width: 104px;
  aspect-ratio: 16 / 11;
  border-radius: 10px;
}

.is-compact .body {
  min-width: 0;
}

.is-compact .title {
  margin: 0 0 4px;
  font-size: 0.95rem;
  font-weight: 650;
  line-height: 1.4;
  letter-spacing: -0.005em;
  transition: color 0.15s ease;
}

.is-compact .summary {
  margin: 0;
  font-size: 0.8rem;
  color: var(--ink-soft);
  line-height: 1.55;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.is-compact:hover .title {
  color: var(--accent);
}

/* ---------- 元信息与分类标签 ---------- */
.meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  margin-bottom: 8px;
  font-size: 0.76rem;
  color: var(--ink-soft);
}

.is-compact .meta {
  margin-bottom: 5px;
}

.dot {
  opacity: 0.5;
}

.tag {
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 0.72rem;
  font-weight: 650;
  line-height: 1.5;
  color: var(--tc);
  background: color-mix(in srgb, var(--tc) 12%, transparent);
}

.tag[data-t='plugin'] {
  --tc: #4353e8;
}
.tag[data-t='dev'] {
  --tc: #0b7c6f;
}
.tag[data-t='method'] {
  --tc: #b45309;
}
.tag[data-t='news'] {
  --tc: #3f4d66;
}

html[data-theme='dark'] .tag[data-t='plugin'] {
  --tc: #8f9dff;
}
html[data-theme='dark'] .tag[data-t='dev'] {
  --tc: #4fd1bd;
}
html[data-theme='dark'] .tag[data-t='method'] {
  --tc: #f5a524;
}
html[data-theme='dark'] .tag[data-t='news'] {
  --tc: #a9b6cc;
}

@media (max-width: 640px) {
  .article-card.is-featured {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    padding: 12px;
    border-radius: 18px;
  }

  .is-featured .cover {
    aspect-ratio: 16 / 9;
  }

  .is-featured .body {
    padding: 0 2px 2px;
  }

  .is-featured .title {
    font-size: 1.125rem;
  }

  .is-featured .summary {
    font-size: 0.82rem;
    -webkit-line-clamp: 2;
  }

  .article-card.is-compact {
    grid-template-columns: 86px minmax(0, 1fr);
    gap: 11px;
    padding: 11px 0;
  }

  .is-compact .cover {
    width: 86px;
    aspect-ratio: auto;
    height: 64px;
  }

  .is-compact .title {
    font-size: 0.875rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .is-compact .summary {
    display: -webkit-box;
    -webkit-line-clamp: 1;
    -webkit-box-orient: vertical;
    white-space: normal;
  }
}
</style>
