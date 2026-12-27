/**
 * Uploads P0 — 管理员图片上传（工具图标 / 文章封面）
 */
const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const jwt = require('jsonwebtoken')
const { setupTestEnv, cleanupDb, startServer } = require('./helpers')

const dbFile = setupTestEnv()
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), '404home-uploads-test-'))
process.env.UPLOAD_DIR = uploadDir

const { seed } = require('../seed')
const { createApp } = require('../app')

seed()
const app = createApp()

let api

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg=='

function adminJwt() {
  return jwt.sign(
    { id: 1, username: 'admin', role: 'admin' },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  )
}

before(async () => {
  api = await startServer(app)
})

after(async () => {
  if (api) await api.close()
  cleanupDb(dbFile)
  fs.rmSync(uploadDir, { recursive: true, force: true })
})

describe('uploads P0', () => {
  it('requires admin auth to upload', async () => {
    const res = await api.request('POST', '/api/uploads', {
      body: { dataUrl: `data:image/png;base64,${PNG_1X1}` }
    })
    assert.equal(res.status, 401)
    assert.ok(res.data.error)
  })

  it('rejects non-image data url', async () => {
    const res = await api.request('POST', '/api/uploads', {
      token: adminJwt(),
      body: { dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }
    })
    assert.equal(res.status, 400)
    assert.ok(res.data.error)
  })

  it('uploads image, serves it publicly, and stores as tool icon', async () => {
    const token = adminJwt()
    const up = await api.request('POST', '/api/uploads', {
      token,
      body: { dataUrl: `data:image/png;base64,${PNG_1X1}`, filename: 'logo.png' }
    })
    assert.equal(up.status, 200)
    assert.match(up.data.url, /^\/api\/uploads\/img_\d+_[a-f0-9]+\.png$/)
    assert.equal(up.data.size, Buffer.from(PNG_1X1, 'base64').length)

    const fileRes = await fetch(`${api.base}${up.data.url}`)
    assert.equal(fileRes.status, 200)
    assert.match(fileRes.headers.get('content-type') || '', /^image\/png/)
    const bytes = Buffer.from(await fileRes.arrayBuffer())
    assert.deepEqual(bytes, Buffer.from(PNG_1X1, 'base64'))

    const created = await api.request('POST', '/api/tools', {
      token,
      body: { name: 'DeepSeek2', slug: `deepseek-${Date.now()}`, icon: up.data.url }
    })
    assert.equal(created.status, 200)
    assert.equal(created.data.icon, up.data.url)

    const fetched = await api.request('GET', `/api/tools/${created.data.id}`)
    assert.equal(fetched.data.icon, up.data.url)
  })

  it('stores uploaded cover on post', async () => {
    const token = adminJwt()
    const up = await api.request('POST', '/api/uploads', {
      token,
      body: { dataUrl: `data:image/png;base64,${PNG_1X1}` }
    })
    assert.equal(up.status, 200)
    const post = await api.request('POST', '/api/posts', {
      token,
      body: {
        type: 'news',
        title: '带封面图的文章',
        cover: up.data.url,
        lifecycle: 'draft'
      }
    })
    assert.equal(post.status, 200)
    assert.equal(post.data.cover, up.data.url)
  })

  it('blocks path traversal and non-image files on GET', async () => {
    const traversal = await api.request('GET', '/api/uploads/..%2Fpackage.json')
    assert.ok([404, 400].includes(traversal.status))
    const txt = await api.request('GET', '/api/uploads/test.txt')
    assert.equal(txt.status, 404)
  })
})
