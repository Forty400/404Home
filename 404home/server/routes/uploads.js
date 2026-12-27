const Router = require('koa-router')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { authRequired } = require('../middleware/auth')

const router = new Router({ prefix: '/api/uploads' })

const MAX_BYTES = 5 * 1024 * 1024

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
}

const EXT_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

function uploadDir() {
  return process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.join(__dirname, '..', 'data', 'uploads')
}

function ensureUploadDir() {
  const dir = uploadDir()
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}

function parseDataUrl(value) {
  if (typeof value !== 'string') return null
  const match = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([\s\S]+)$/i.exec(value.trim())
  if (!match) return null
  const mime = match[1].toLowerCase().replace('image/jpg', 'image/jpeg')
  const base64 = match[2].replace(/\s+/g, '')
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null
  const buffer = Buffer.from(base64, 'base64')
  if (!buffer.length) return null
  return { mime, buffer }
}

/** POST /api/uploads  { dataUrl, filename? } -> { url, filename, size } */
router.post('/', authRequired, async (ctx) => {
  const body = ctx.request.body || {}
  const parsed = parseDataUrl(body.dataUrl || body.data)
  if (!parsed) {
    ctx.status = 400
    ctx.body = { error: '仅支持 PNG / JPG / WEBP / GIF 图片（data URL base64）' }
    return
  }
  if (parsed.buffer.length > MAX_BYTES) {
    ctx.status = 413
    ctx.body = { error: '图片过大，请控制在 5MB 以内' }
    return
  }
  const ext = MIME_EXT[parsed.mime]
  const filename = `img_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`
  const dir = ensureUploadDir()
  await fs.promises.writeFile(path.join(dir, filename), parsed.buffer)
  ctx.body = {
    url: `/api/uploads/${filename}`,
    filename,
    size: parsed.buffer.length
  }
})

/** GET /api/uploads/:name — public static image delivery */
router.get('/:name', async (ctx) => {
  const name = String(ctx.params.name || '')
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name.includes('..')) {
    ctx.status = 404
    ctx.body = { error: '文件不存在' }
    return
  }
  const ext = path.extname(name).toLowerCase()
  const mime = EXT_MIME[ext]
  if (!mime) {
    ctx.status = 404
    ctx.body = { error: '文件不存在' }
    return
  }
  const filePath = path.join(uploadDir(), name)
  if (!fs.existsSync(filePath)) {
    ctx.status = 404
    ctx.body = { error: '文件不存在' }
    return
  }
  ctx.type = mime
  ctx.set('Cache-Control', 'public, max-age=31536000, immutable')
  ctx.body = fs.createReadStream(filePath)
})

module.exports = router
