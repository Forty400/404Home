<template>
  <div class="page container">
    <div class="section-title">
      <h2>教程资源</h2>
    </div>
    <div v-if="phase === 'loading'" class="skeleton-stack" aria-busy="true" aria-label="加载教程">
      <div class="skeleton skeleton-card" />
      <div class="skeleton skeleton-card" />
    </div>
    <div v-else class="list">
      <article v-for="item in items" :key="item.id" class="card-panel item">
        <PostCover class="cover" :post="item" size="sm" />
        <div class="item-body">
          <h3><RouterLink :to="`/tutorials/${item.id}`">{{ item.title }}</RouterLink></h3>
          <p>{{ item.summary }}</p>
          <time>{{ item.created_at }}</time>
        </div>
      </article>
      <p v-if="phase === 'empty'" class="empty">暂无教程</p>
    </div>
  </div>
</template>

<script>
import { computed, onMounted, ref } from 'vue'
import { api } from '@/api'
import PostCover from '@/components/PostCover.vue'
import { listPhase } from '@/utils/listPhase'

export default {
  name: 'TutorialsView',
  components: { PostCover },
  setup() {
    const items = ref([])
    const loading = ref(true)
    const phase = computed(() => listPhase(loading.value, items.value.length))

    onMounted(async () => {
      loading.value = true
      try {
        items.value = await api.getPosts({ type: 'tutorial' })
      } catch {
        items.value = []
      } finally {
        loading.value = false
      }
    })
    return { items, phase }
  }
}
</script>

<style scoped>
.list {
  display: grid;
  gap: 14px;
}
.item {
  display: grid;
  grid-template-columns: 116px minmax(0, 1fr);
  gap: 16px;
  align-items: center;
  padding: 16px 18px;
}
.cover {
  width: 116px;
  aspect-ratio: 16 / 11;
  border-radius: 10px;
}
.item-body {
  min-width: 0;
}
h3 {
  margin: 0 0 8px;
  font-family: var(--font-display);
}
p {
  margin: 0;
  color: var(--ink-soft);
  line-height: 1.6;
}
time {
  display: inline-block;
  margin-top: 10px;
  font-size: 0.82rem;
  color: var(--ink-soft);
}
@media (max-width: 640px) {
  .item {
    grid-template-columns: 88px minmax(0, 1fr);
    gap: 12px;
  }
  .cover {
    width: 88px;
    height: 64px;
    aspect-ratio: auto;
  }
}
</style>
