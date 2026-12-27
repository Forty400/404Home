<template>
  <div>
    <div class="head">
      <h1>工具管理</h1>
      <button class="btn btn-primary" type="button" @click="openCreate">新增工具</button>
    </div>

    <div class="card-panel table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>图标</th>
            <th>名称</th>
            <th>分类</th>
            <th>标记</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="tool in tools" :key="tool.id">
            <td>
              <ToolIcon class="row-icon" :tool="tool" />
            </td>
            <td>
              <strong>{{ tool.name }}</strong>
              <div class="sub">{{ tool.summary }}</div>
            </td>
            <td>{{ tool.category_name || '-' }}</td>
            <td>
              <span v-if="tool.is_hot" class="badge badge-hot">热门</span>
              <span v-if="tool.is_new" class="badge badge-new">新</span>
            </td>
            <td>{{ tool.enabled ? '启用' : '停用' }}</td>
            <td class="actions">
              <button class="btn btn-ghost" type="button" @click="openEdit(tool)">编辑</button>
              <button class="btn btn-ghost" type="button" @click="remove(tool)">删除</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="showForm" class="modal">
      <form class="card-panel form" @submit.prevent="save">
        <h2>{{ form.id ? '编辑工具' : '新增工具' }}</h2>
        <div class="field">
          <label>名称</label>
          <input v-model="form.name" required />
        </div>
        <div class="field">
          <label>Slug</label>
          <input v-model="form.slug" required />
        </div>
        <div class="field">
          <label>简介</label>
          <textarea v-model="form.summary" />
        </div>
        <div class="field">
          <label>官网 URL</label>
          <input v-model="form.url" />
        </div>
        <div class="field">
          <label>工具图标（上传图片或填写图片 URL）</label>
          <div class="icon-editor">
            <ToolIcon class="preview-icon" :tool="{ icon: form.icon, name: form.name }" />
            <div class="icon-editor-main">
              <input v-model="form.icon" placeholder="/api/uploads/... 或 https://..." />
              <div class="upload-row">
                <label class="btn btn-ghost upload-btn" :class="{ disabled: uploadingIcon }">
                  {{ uploadingIcon ? '上传中…' : '上传图标' }}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    :disabled="uploadingIcon"
                    @change="onIconFile"
                  />
                </label>
                <button v-if="form.icon" class="btn btn-ghost" type="button" @click="form.icon = ''">清除</button>
              </div>
              <p v-if="iconError" class="error">{{ iconError }}</p>
            </div>
          </div>
          <p class="hint">建议 1:1 方形图，PNG / WEBP 透明底更佳；留空时显示工具名称首字。</p>
        </div>
        <div class="field">
          <label>分类</label>
          <select v-model.number="form.category_id">
            <option :value="null">未分类</option>
            <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </div>
        <div class="field">
          <label>标签（逗号分隔）</label>
          <input v-model="tagsText" />
        </div>
        <div class="field">
          <label>定价形态</label>
          <input v-model="form.pricing" placeholder="如：免费增值 / 订阅制" />
        </div>
        <div class="field">
          <label>地区可用性</label>
          <input v-model="form.region_avail" placeholder="如：国内可用 / 海外为主" />
        </div>
        <div class="field">
          <label>适合场景</label>
          <input v-model="form.scenario" placeholder="如：快速生成 PPT" />
        </div>
        <div class="checks">
          <label><input v-model="form.is_hot" type="checkbox" /> 热门</label>
          <label><input v-model="form.is_new" type="checkbox" /> 最新</label>
          <label><input v-model="form.enabled" type="checkbox" /> 启用</label>
        </div>
        <div class="field">
          <label>排序</label>
          <input v-model.number="form.sort" type="number" />
        </div>
        <p v-if="error" class="error">{{ error }}</p>
        <div class="actions">
          <button class="btn btn-ghost" type="button" @click="showForm = false">取消</button>
          <button class="btn btn-primary" type="submit">保存</button>
        </div>
      </form>
    </div>
  </div>
</template>

<script>
import { onMounted, reactive, ref } from 'vue'
import { api } from '@/api'
import ToolIcon from '@/components/ToolIcon.vue'
import { uploadImageFile } from '@/utils/uploadImage'

function emptyForm() {
  return {
    id: null,
    name: '',
    slug: '',
    summary: '',
    url: '',
    icon: '',
    category_id: null,
    pricing: '',
    region_avail: '',
    scenario: '',
    is_hot: false,
    is_new: false,
    enabled: true,
    sort: 0
  }
}

export default {
  name: 'AdminTools',
  components: { ToolIcon },
  setup() {
    const tools = ref([])
    const categories = ref([])
    const showForm = ref(false)
    const form = reactive(emptyForm())
    const tagsText = ref('')
    const error = ref('')
    const uploadingIcon = ref(false)
    const iconError = ref('')

    async function load() {
      const [toolRes, cats] = await Promise.all([
        api.getTools({ all: 1, pageSize: 200 }),
        api.getCategories()
      ])
      tools.value = toolRes.items
      categories.value = cats
    }

    function openCreate() {
      Object.assign(form, emptyForm())
      tagsText.value = ''
      error.value = ''
      iconError.value = ''
      showForm.value = true
    }

    function openEdit(tool) {
      Object.assign(form, {
        id: tool.id,
        name: tool.name,
        slug: tool.slug,
        summary: tool.summary,
        url: tool.url,
        icon: tool.icon || '',
        category_id: tool.category_id,
        pricing: tool.pricing || '',
        region_avail: tool.region_avail || '',
        scenario: tool.scenario || '',
        is_hot: tool.is_hot,
        is_new: tool.is_new,
        enabled: tool.enabled,
        sort: tool.sort
      })
      tagsText.value = (tool.tags || []).join(',')
      error.value = ''
      iconError.value = ''
      showForm.value = true
    }

    async function onIconFile(event) {
      const file = event.target.files && event.target.files[0]
      event.target.value = ''
      if (!file) return
      iconError.value = ''
      uploadingIcon.value = true
      try {
        const res = await uploadImageFile(file)
        form.icon = res.url
      } catch (e) {
        iconError.value = e.message || '上传失败，请重试'
      } finally {
        uploadingIcon.value = false
      }
    }

    async function save() {
      error.value = ''
      const payload = {
        ...form,
        tags: tagsText.value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      }
      try {
        if (form.id) {
          await api.updateTool(form.id, payload)
        } else {
          await api.createTool(payload)
        }
        showForm.value = false
        await load()
      } catch (e) {
        error.value = e.message
      }
    }

    async function remove(tool) {
      if (!confirm(`确定删除「${tool.name}」？`)) return
      await api.deleteTool(tool.id)
      await load()
    }

    onMounted(load)

    return {
      tools,
      categories,
      showForm,
      form,
      tagsText,
      error,
      uploadingIcon,
      iconError,
      openCreate,
      openEdit,
      onIconFile,
      save,
      remove
    }
  }
}
</script>

<style scoped>
.head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
h1, h2 {
  margin: 0;
  font-family: var(--font-display);
}
.table-wrap {
  overflow: auto;
}
.sub {
  color: var(--ink-soft);
  font-size: 0.84rem;
  margin-top: 4px;
}
.actions {
  display: flex;
  gap: 8px;
}
.row-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: var(--accent-soft);
  color: var(--accent);
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 0.9rem;
}
.icon-editor {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}
.preview-icon {
  width: 72px;
  height: 72px;
  border-radius: 16px;
  display: grid;
  place-items: center;
  background: var(--accent-soft);
  color: var(--accent);
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 1.5rem;
  box-shadow: inset 0 0 0 1px var(--line);
}
.icon-editor-main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 6px;
}
.upload-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.upload-btn {
  cursor: pointer;
  display: inline-flex;
  align-items: center;
}
.upload-btn.disabled {
  opacity: 0.6;
  pointer-events: none;
}
.hint {
  margin: 0;
  color: var(--ink-soft);
  font-size: 0.8rem;
}
.modal {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--ink) 40%, transparent);
  display: grid;
  place-items: center;
  padding: 20px;
  z-index: 50;
}
.form {
  width: min(520px, 100%);
  padding: 22px;
  max-height: 90vh;
  overflow: auto;
}
.checks {
  display: flex;
  gap: 16px;
  margin-bottom: 14px;
}
.error {
  color: var(--hot);
}
</style>
