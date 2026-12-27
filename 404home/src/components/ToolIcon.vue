<template>
  <span class="tool-icon" :class="{ 'has-image': showImage }" aria-hidden="true">
    <img
      v-if="showImage"
      class="tool-icon-img"
      :src="imageUrl"
      alt=""
      loading="lazy"
      @error="failed = true"
    />
    <span v-else class="tool-icon-fallback">{{ initial }}</span>
  </span>
</template>

<script>
import { computed, ref, watch } from 'vue'
import { toolIconUrl } from '@/utils/media'

export default {
  name: 'ToolIcon',
  props: {
    tool: { type: Object, required: true }
  },
  setup(props) {
    const failed = ref(false)
    const imageUrl = computed(() => toolIconUrl(props.tool))
    const showImage = computed(() => !!imageUrl.value && !failed.value)
    const initial = computed(() => {
      const name = props.tool.name || '?'
      return String(name).slice(0, 1).toUpperCase()
    })

    watch(imageUrl, () => {
      failed.value = false
    })

    return { failed, imageUrl, showImage, initial }
  }
}
</script>

<style scoped>
.tool-icon {
  overflow: hidden;
  flex: 0 0 auto;
}

.tool-icon.has-image {
  background: #fff;
}

.tool-icon-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
