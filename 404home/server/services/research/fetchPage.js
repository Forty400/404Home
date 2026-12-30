/**
 * fetch_page — SSRF-safe public web page fetcher for the AI researcher.
 *
 * Hard rules (spec 2.3):
 * - http/https only, no embedded credentials, port 80/443 only
 * - host must not be localhost / *.local; every DNS-resolved IP must be public
 * - redirects followed manually (<=3 hops), each hop re-validated
 * - timeout 8s, text/html or text/plain only, download <=200KB, text <=20KB
 * - never throws: all failures come back as { ok:false, code }
 */
const dns = require('node:dns')
const net = require('node:net')

const DEFAULT_TIMEOUT_MS = 8000
const MAX_REDIRECTS = 3
const MAX_DOWNLOAD_BYTES = 200 * 1024
const MAX_TEXT_BYTES = 20 * 1024

function fail(error, code) {
  return { ok: false, error, code }
}

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => ((acc << 8) + Number(part)) >>> 0, 0)
}

const V4_BLOCKS = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
].map(([base, bits]) => {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return { base: ((ipv4ToInt(base) & mask) >>> 0), mask }
})

function isPrivateV4(ip) {
  const n = ipv4ToInt(ip)
  return V4_BLOCKS.some((b) => ((n & b.mask) >>> 0) === b.base)
}

function isPrivateV6(raw) {
  const ip = raw.toLowerCase()
  if (ip === '::' || ip === '::1') return true
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true // fc00::/7
  if (/^fe[89ab]/.test(ip)) return true // fe80::/10
  // IPv4-mapped (::ffff:127.0.0.1) and IPv4-compatible forms
  const dotted = ip.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  if (dotted && net.isIP(dotted[1]) === 4) return isPrivateV4(dotted[1])
  const hexMapped = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16)
    const lo = parseInt(hexMapped[2], 16)
    return isPrivateV4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
  }
  return false
}

function isPrivateIp(ip) {
  if (!ip) return true
  const addr = String(ip).split('%')[0].toLowerCase()
  const version = net.isIP(addr)
  if (version === 4) return isPrivateV4(addr)
  if (version === 6) return isPrivateV6(addr)
  return true
}

function hostBlocked(hostname) {
  const h = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true
  return false
}

/** Structural URL validation. Returns { ok:true, url } or { ok:false, code }. */
function validateUrl(raw) {
  let url
  try {
    url = new URL(String(raw || '').trim())
  } catch {
    return fail('URL 不合法', 'INVALID_URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return fail('仅支持 http/https 链接', 'URL_BLOCKED')
  }
  if (url.username || url.password) {
    return fail('URL 不允许包含凭据', 'URL_BLOCKED')
  }
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
  if (port !== 80 && port !== 443) {
    return fail('仅允许 80/443 端口', 'URL_BLOCKED')
  }
  if (hostBlocked(url.hostname)) {
    return fail('不允许访问本地地址', 'URL_BLOCKED')
  }
  return { ok: true, url }
}

function defaultLookup(host) {
  return dns.promises.lookup(host, { all: true })
}

/** Every resolved address must be public. Returns { ok:true } or { ok:false, code }. */
async function checkHost(url, lookup) {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (net.isIP(host)) {
    return isPrivateIp(host) ? fail('不允许访问内网地址', 'URL_BLOCKED') : { ok: true }
  }
  let rows
  try {
    rows = await lookup(host, { all: true })
  } catch (err) {
    return fail(`域名解析失败: ${err.message || err}`, 'DNS_ERROR')
  }
  const list = Array.isArray(rows) ? rows : rows ? [rows] : []
  if (!list.length) return fail('域名解析无结果', 'DNS_ERROR')
  for (const row of list) {
    const addr = typeof row === 'string' ? row : row.address
    if (isPrivateIp(addr)) return fail('域名解析到内网地址', 'URL_BLOCKED')
  }
  return { ok: true }
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}

/** Strip scripts/styles/nav/footer, collapse whitespace, keep <title>. */
function cleanHtml(html) {
  const raw = String(html || '')
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = titleMatch
    ? decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    : ''
  let text = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
  text = decodeEntities(text).replace(/\s+/g, ' ').trim()
  return { title, text }
}

/** Cut a string so its UTF-8 byte length stays within maxBytes. */
function utf8Slice(str, maxBytes) {
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str
  let lo = 0
  let hi = str.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (Buffer.byteLength(str.slice(0, mid), 'utf8') <= maxBytes) lo = mid
    else hi = mid - 1
  }
  return str.slice(0, lo)
}

async function readBodyCapped(res, maxBytes) {
  const chunks = []
  let received = 0
  let downloadTruncated = false
  const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null
  if (!reader) {
    const text = await res.text()
    const buf = Buffer.from(String(text || ''), 'utf8')
    if (buf.length > maxBytes) {
      return { buffer: buf.subarray(0, maxBytes), received: buf.length, downloadTruncated: true }
    }
    return { buffer: buf, received: buf.length, downloadTruncated: false }
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value || !value.byteLength) continue
    const prev = received
    received += value.byteLength
    if (received > maxBytes) {
      const remain = maxBytes - prev
      if (remain > 0) chunks.push(Buffer.from(value).subarray(0, remain))
      downloadTruncated = true
      try {
        await reader.cancel()
      } catch {
        /* ignore */
      }
      break
    }
    chunks.push(Buffer.from(value))
  }
  return { buffer: Buffer.concat(chunks), received, downloadTruncated }
}

/**
 * @param {string} rawUrl
 * @param {{ fetchImpl?: Function, lookup?: Function, timeoutMs?: number, maxBytes?: number, maxTextBytes?: number }} opts
 */
async function fetchPage(rawUrl, opts = {}) {
  const fetchImpl = opts.fetchImpl || global.fetch
  const lookup = opts.lookup || defaultLookup
  const timeoutMs = Number(opts.timeoutMs || process.env.FETCH_PAGE_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  const maxBytes = Number(opts.maxBytes) || MAX_DOWNLOAD_BYTES
  const maxTextBytes = Number(opts.maxTextBytes) || MAX_TEXT_BYTES

  const start = String(rawUrl || '').trim()
  if (!start) return fail('url 不能为空', 'MISSING_URL')

  const controller = new AbortController()
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try {
        controller.abort()
      } catch {
        /* ignore */
      }
      const err = new Error('抓取超时')
      err.name = 'AbortError'
      reject(err)
    }, timeoutMs)
  })

  async function run() {
    let current = start
    let redirects = 0
    for (;;) {
      const check = validateUrl(current)
      if (!check.ok) return check
      const hostCheck = await checkHost(check.url, lookup)
      if (!hostCheck.ok) return hostCheck

      const res = await fetchImpl(check.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': '404Home-Research/1.0 (+https://forty40.online)',
          Accept: 'text/html,text/plain;q=0.9'
        }
      })

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        if (!location) return fail('重定向缺少 Location', 'BAD_REDIRECT')
        redirects++
        if (redirects > MAX_REDIRECTS) return fail('重定向次数过多', 'TOO_MANY_REDIRECTS')
        try {
          current = new URL(location, check.url).toString()
        } catch {
          return fail('重定向地址不合法', 'BAD_REDIRECT')
        }
        continue
      }
      if (!res.ok) return fail(`目标站点返回 ${res.status}`, 'HTTP_STATUS')

      const contentType = String(res.headers.get('content-type') || '').toLowerCase()
      if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
        return fail('不支持的内容类型', 'UNSUPPORTED_CONTENT_TYPE')
      }

      const { buffer, received, downloadTruncated } = await readBodyCapped(res, maxBytes)
      const raw = buffer.toString('utf8')
      const { title, text } = cleanHtml(raw)
      const clipped = utf8Slice(text, maxTextBytes)
      const textTruncated = clipped.length < text.length
      return {
        ok: true,
        url: check.url.toString(),
        title: title || check.url.hostname,
        text: clipped,
        bytes: received,
        truncated: downloadTruncated || textTruncated,
        untrusted: true
      }
    }
  }

  try {
    return await Promise.race([run(), timeout])
  } catch (err) {
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      return fail('抓取超时', 'FETCH_TIMEOUT')
    }
    return fail(`抓取失败: ${err.message || err}`, 'FETCH_ERROR')
  } finally {
    if (timer) clearTimeout(timer)
  }
}

module.exports = {
  fetchPage,
  validateUrl,
  isPrivateIp,
  cleanHtml,
  MAX_REDIRECTS,
  MAX_DOWNLOAD_BYTES,
  MAX_TEXT_BYTES
}
