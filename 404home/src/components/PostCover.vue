<template>
  <span
    class="post-cover"
    :class="[`is-${size}`, { 'has-image': showImage }]"
    :data-topic="topic"
    aria-hidden="true"
  >
    <img
      v-if="showImage"
      class="cover-img"
      :src="imageUrl"
      alt=""
      loading="lazy"
      @error="failed = true"
    />
    <span v-else class="num">{{ num }}</span>
  </span>
</template>

<script>
import { computed, ref, watch } from 'vue'
import { coverNumOf, coverTopicOf } from '@/utils/postCover'
import { postCoverUrl } from '@/utils/media'

export default {
  name: 'PostCover',
  props: {
    post: { type: Object, required: true },
    size: {
      type: String,
      default: 'md',
      validator: (v) => ['sm', 'md', 'lg'].includes(v)
    }
  },
  setup(props) {
    const topic = computed(() => coverTopicOf(props.post))
    const num = computed(() => coverNumOf(props.post))
    const failed = ref(false)
    const imageUrl = computed(() => postCoverUrl(props.post))
    const showImage = computed(() => !!imageUrl.value && !failed.value)

    watch(imageUrl, () => {
      failed.value = false
    })

    return { topic, num, failed, imageUrl, showImage }
  }
}
</script>

<style scoped>
/* 有 cover 图片时优先显示图片；无图或加载失败回退到分类渐变 + 文章编号 */
.post-cover {
  position: relative;
  display: block;
  overflow: hidden;
  border-radius: 12px;
  background-color: #4f63f6;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
}

.post-cover.has-image {
  background-color: color-mix(in srgb, var(--ink) 6%, transparent);
  background-image: none;
  box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.08);
}

.cover-img {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.post-cover[data-topic='plugin'] {
  background-image:
    radial-gradient(circle at 84% 12%, rgba(255, 255, 255, 0.3), transparent 42%),
    radial-gradient(circle at 2px 2px, rgba(255, 255, 255, 0.34) 1.6px, transparent 0),
    linear-gradient(135deg, #4f63f6, #7b5cfa);
  background-size: auto, 20px 20px, 100% 100%;
}

.post-cover[data-topic='dev'] {
  background-image:
    radial-gradient(circle at 84% 12%, rgba(255, 255, 255, 0.28), transparent 44%),
    repeating-linear-gradient(118deg, rgba(255, 255, 255, 0.14) 0 2px, transparent 2px 24px),
    linear-gradient(135deg, #0c8274, #1fb6a6);
  background-size: auto, auto, 100% 100%;
}

.post-cover[data-topic='method'] {
  background-image:
    radial-gradient(circle at 84% 12%, rgba(255, 255, 255, 0.26), transparent 44%),
    repeating-radial-gradient(circle at 88% 86%, rgba(255, 255, 255, 0.18) 0 2px, transparent 2px 24px),
    linear-gradient(135deg, #c2410c, #f59e0b);
  background-size: auto, auto, 100% 100%;
}

.post-cover[data-topic='news'] {
  background-image:
    radial-gradient(circle at 84% 12%, rgba(255, 255, 255, 0.2), transparent 42%),
    repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.13) 0 1px, transparent 1px 15px),
    linear-gradient(135deg, #1f2937, #4b5a72);
  background-size: auto, auto, 100% 100%;
}


.num {
  position: absolute;
  right: 10px;
  bottom: -8px;
  font-family: var(--font-serif);
  font-weight: 700;
  font-style: normal;
  font-size: 44px;
  line-height: 1;
  letter-spacing: -0.05em;
  color: rgba(255, 255, 255, 0.28);
  pointer-events: none;
}

.is-sm .num {
  right: 6px;
  bottom: -3px;
  font-size: 26px;
}

.is-lg .num {
  right: 12px;
  bottom: -10px;
  font-size: 60px;
}

@media (max-width: 640px) {
  .is-lg .num {
    right: 10px;
    bottom: -8px;
    font-size: 54px;
  }
}
</style>
