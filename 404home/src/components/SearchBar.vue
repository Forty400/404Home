<template>
  <form class="search-bar" :class="`mode-${mode}`" role="search" @submit.prevent="onSubmit">
    <div class="sb-top">
      <div class="sb-modes" role="tablist" aria-label="搜索方式">
        <button
          v-for="item in modeList"
          :key="item.value"
          type="button"
          role="tab"
          class="sb-mode"
          :class="{ on: mode === item.value }"
          :aria-selected="mode === item.value ? 'true' : 'false'"
          @click="setMode(item.value)"
        >
          {{ item.label }}
        </button>
      </div>
      <span v-if="note" class="sb-note">{{ note }}</span>
    </div>

    <div class="sb-row">
      <input
        v-model="keyword"
        type="search"
        :placeholder="current.placeholder"
        :aria-label="current.ariaLabel"
        autocomplete="off"
      />
      <button class="sb-go" type="submit">
        {{ current.action }}
        <span class="arr" aria-hidden="true">→</span>
      </button>
    </div>

    <div v-if="showHints" class="sb-hints" aria-label="示例">
      <span class="sb-hints-label">试试</span>
      <button
        v-for="hint in current.hints"
        :key="hint"
        type="button"
        class="sb-hint"
        @click="pickHint(hint)"
      >
        {{ hint }}
      </button>
    </div>
  </form>
</template>

<script>
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { SEARCH_HINTS, SMART_HINTS } from '@/utils/searchHints'

const MODES = {
  smart: {
    value: 'smart',
    label: '✦ 一句话找工具',
    placeholder: '描述你要做的事，例如：帮我做一份年终汇报 PPT',
    ariaLabel: '用一句话描述需求找工具',
    action: '智能匹配',
    route: 'smart-search',
    hints: SMART_HINTS
  },
  keyword: {
    value: 'keyword',
    label: '关键词搜',
    placeholder: '输入工具名，例如：PPT、配音、编程',
    ariaLabel: '输入关键词搜索 AI 工具',
    action: '搜工具',
    route: 'search',
    hints: SEARCH_HINTS
  }
}

export default {
  name: 'SearchBar',
  props: {
    modelValue: { type: String, default: '' },
    /** Initial mode; home uses smart, search page uses keyword. */
    defaultMode: {
      type: String,
      default: 'smart',
      validator: (v) => v in MODES
    },
    /** Extra line on the right of the mode switch (hidden when empty). */
    note: { type: String, default: '' },
    showHints: { type: Boolean, default: true }
  },
  emits: ['update:modelValue', 'submit'],
  setup(props, { emit }) {
    const router = useRouter()
    const keyword = ref(props.modelValue || '')
    const mode = ref(props.defaultMode in MODES ? props.defaultMode : 'smart')
    const modeList = [MODES.smart, MODES.keyword]
    const current = computed(() => MODES[mode.value])

    watch(
      () => props.modelValue,
      (v) => {
        keyword.value = v || ''
      }
    )

    function setMode(next) {
      if (next in MODES) mode.value = next
    }

    function go(q, nextMode) {
      const name = MODES[nextMode].route
      router.push({ name, query: q ? { q } : {} })
    }

    function submitWith(q) {
      emit('update:modelValue', q)
      emit('submit', { q, mode: mode.value })
      go(q, mode.value)
    }

    function onSubmit() {
      submitWith(keyword.value.trim())
    }

    function pickHint(hint) {
      keyword.value = hint
      submitWith(hint)
    }

    return { keyword, mode, modeList, current, setMode, onSubmit, pickHint }
  }
}
</script>

<style scoped>
.search-bar {
  width: min(720px, 100%);
  background: var(--bg-elevated);
  border: 1px solid var(--line);
  border-radius: 18px;
  padding: 12px 12px 12px 14px;
  box-shadow: 0 20px 44px -24px rgba(15, 23, 42, 0.32), 0 2px 6px rgba(15, 23, 42, 0.04);
}

.sb-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.sb-modes {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 11px;
  background: color-mix(in srgb, var(--ink) 5%, var(--bg-elevated));
}

.sb-mode {
  border: 0;
  background: none;
  font-family: inherit;
  border-radius: 9px;
  padding: 6px 12px;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ink-soft);
  white-space: nowrap;
  cursor: pointer;
}

.sb-mode:hover {
  color: var(--ink);
}

.sb-mode.on {
  background: var(--bg-elevated);
  color: var(--accent);
  font-weight: 700;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.14);
}

.sb-note {
  font-size: 12px;
  color: var(--ink-soft);
  white-space: nowrap;
}

.sb-row {
  display: flex;
  gap: 8px;
}

.sb-row input {
  flex: 1;
  min-width: 0;
  height: 46px;
  padding: 0 14px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--ink) 3%, var(--bg-elevated));
  color: var(--ink);
  font-size: 0.92rem;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}

.sb-row input::placeholder {
  color: var(--ink-soft);
  opacity: 0.75;
}

.sb-row input:focus {
  border-color: var(--accent);
  background: var(--bg-elevated);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
}

.sb-go {
  height: 46px;
  padding: 0 20px;
  border: 0;
  border-radius: 12px;
  background: linear-gradient(180deg, #5a77ff, #4361f5);
  color: #fff;
  font-family: inherit;
  font-weight: 650;
  font-size: 0.92rem;
  white-space: nowrap;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: 0 10px 20px -10px rgba(67, 97, 245, 0.75);
  transition: filter 0.15s ease;
}

.sb-go:hover {
  filter: brightness(1.05);
}

.arr {
  transition: transform 0.15s ease;
}

.sb-go:hover .arr {
  transform: translateX(2px);
}

.sb-hints {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
}

.sb-hints-label {
  font-size: 12px;
  color: var(--ink-soft);
  margin-right: 2px;
}

.sb-hint {
  border: 0;
  font-family: inherit;
  background: color-mix(in srgb, var(--ink) 4%, var(--bg-elevated));
  color: var(--ink-soft);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.15s ease, background 0.15s ease;
}

.sb-hint:hover {
  color: var(--accent);
  background: var(--accent-soft);
}

@media (max-width: 640px) {
  .search-bar {
    padding: 10px 10px 12px;
    border-radius: 16px;
  }

  .sb-top {
    flex-direction: column;
    align-items: stretch;
    gap: 0;
  }

  .sb-note {
    display: none;
  }

  .sb-modes {
    display: flex;
  }

  .sb-mode {
    flex: 1;
    text-align: center;
    padding: 7px 6px;
  }

  .sb-row {
    flex-direction: column;
  }

  .sb-row input,
  .sb-go {
    height: 44px;
  }

  .sb-go {
    justify-content: center;
  }

  .sb-hints {
    flex-wrap: nowrap;
    overflow-x: auto;
    margin: 10px -10px 0;
    padding: 0 10px 2px;
    scrollbar-width: none;
  }

  .sb-hints::-webkit-scrollbar {
    display: none;
  }

  .sb-hints-label,
  .sb-hint {
    flex: 0 0 auto;
  }
}
</style>
