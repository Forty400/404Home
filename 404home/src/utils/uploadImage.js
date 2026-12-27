import { api } from '@/api'

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/**
 * 校验上传图片（管理员图标/封面上传共用）
 * @param {File} file
 * @returns {string} 错误信息，空字符串表示通过
 */
export function validateImageFile(file) {
  if (!file) return '请选择图片文件'
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    return '仅支持 PNG / JPG / WEBP / GIF 图片'
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return '图片过大，请控制在 5MB 以内'
  }
  return ''
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败，请重试'))
    reader.readAsDataURL(file)
  })
}

/**
 * 上传图片并返回可访问 URL（/api/uploads/xxx）
 * @param {File} file
 * @returns {Promise<{ url: string, filename: string, size: number }>}
 */
export async function uploadImageFile(file) {
  const err = validateImageFile(file)
  if (err) throw new Error(err)
  const dataUrl = await readFileAsDataUrl(file)
  return api.uploadImage({ dataUrl, filename: file.name })
}
