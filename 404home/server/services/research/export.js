/**
 * Report export helpers — zero new dependencies (spec 2.9).
 * md: content_md + "## 来源" numbered list
 * doc: HTML wrapper with Word MIME, every model output HTML-escaped
 * pdf: browser print (frontend), not built here
 */

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** First `# 标题` line, else query's first 40 chars. */
function reportTitle(contentMd, query) {
  const first = String(contentMd || '')
    .split(/\r?\n/)
    .find((line) => line.trim())
  const match = first ? first.match(/^#\s+(.+)$/) : null
  const title = match ? match[1].trim() : String(query || '').trim().slice(0, 40)
  return (title || '未命名报告').slice(0, 80)
}

/** Public URL for a source: web urls as-is; site relative paths prefixed by SITE_BASE_URL when set. */
function sourceUrl(src) {
  const raw = String((src && src.url) || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return raw
  const base = String(process.env.SITE_BASE_URL || '').replace(/\/$/, '')
  if (!base) return ''
  return `${base}${raw.startsWith('/') ? '' : '/'}${raw}`
}

function toMarkdown(report) {
  const md = String((report && report.content_md) || '').trim()
  const sources = Array.isArray(report && report.sources) ? report.sources : []
  const lines = [md]
  if (sources.length) {
    lines.push('', '## 来源')
    sources.forEach((s, i) => {
      const url = sourceUrl(s)
      const title = String(s.title || url || '来源').replace(/[\[\]]/g, '')
      lines.push(url ? `${i + 1}. [${title}](${url})` : `${i + 1}. ${title}`)
    })
  }
  return `${lines.join('\n')}\n`
}

function inlineMd(text) {
  let s = escapeHtml(text)
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>')
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  return s
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())
}

/** Minimal Markdown → HTML for the .doc wrapper. Input is escaped before conversion. */
function mdToHtml(md) {
  const lines = String(md || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
  const out = []
  let list = null
  let para = []
  let table = null
  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${para.map(inlineMd).join('<br>')}</p>`)
      para = []
    }
  }
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`)
      list = null
    }
  }
  const closeTable = () => {
    if (table) {
      out.push('</tbody></table>')
      table = null
    }
  }
  for (const line of lines) {
    const t = line.trim()
    if (!t) {
      flushPara()
      closeList()
      closeTable()
      continue
    }
    if (t.startsWith('|') && t.endsWith('|')) {
      flushPara()
      closeList()
      const cells = splitTableRow(t)
      if (!table) {
        table = true
        out.push('<table><thead><tr>')
        out.push(cells.map((c) => `<th>${inlineMd(c)}</th>`).join(''))
        out.push('</tr></thead><tbody>')
        continue
      }
      if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue
      out.push(`<tr>${cells.map((c) => `<td>${inlineMd(c)}</td>`).join('')}</tr>`)
      continue
    }
    closeTable()
    const h = t.match(/^(#{1,3})\s+(.+)$/)
    if (h) {
      flushPara()
      closeList()
      const lvl = h[1].length
      out.push(`<h${lvl}>${inlineMd(h[2])}</h${lvl}>`)
      continue
    }
    const ul = t.match(/^[-*]\s+(.+)$/)
    if (ul) {
      flushPara()
      if (list !== 'ul') {
        closeList()
        out.push('<ul>')
        list = 'ul'
      }
      out.push(`<li>${inlineMd(ul[1])}</li>`)
      continue
    }
    const ol = t.match(/^\d+[.)]\s+(.+)$/)
    if (ol) {
      flushPara()
      if (list !== 'ol') {
        closeList()
        out.push('<ol>')
        list = 'ol'
      }
      out.push(`<li>${inlineMd(ol[1])}</li>`)
      continue
    }
    para.push(t)
  }
  flushPara()
  closeList()
  closeTable()
  return out.join('\n')
}

function toWordHtml(report) {
  const title = escapeHtml((report && report.title) || '研究报告')
  const body = mdToHtml(report && report.content_md)
  const sources = Array.isArray(report && report.sources) ? report.sources : []
  let srcHtml = ''
  if (sources.length) {
    const items = sources
      .map((s) => {
        const url = sourceUrl(s)
        const label = escapeHtml(s.title || url || '来源')
        return `<li>${url ? `<a href="${escapeHtml(url)}">${label}</a>` : label}</li>`
      })
      .join('')
    srcHtml = `<h2>来源</h2><ol>${items}</ol>`
  }
  return [
    '<!DOCTYPE html>',
    '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">',
    '<head><meta charset="utf-8">',
    `<title>${title}</title>`,
    '<style>body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;line-height:1.7;font-size:11pt;color:#111}h1{font-size:18pt}h2{font-size:14pt}h3{font-size:12pt}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:4px 8px;text-align:left}code{font-family:Consolas,monospace}</style>',
    '</head><body>',
    body,
    srcHtml,
    '</body></html>'
  ].join('\n')
}

function safeFilename(title, id, ext) {
  const base =
    String(title || '')
      .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || `research-report-${id}`
  const d = new Date()
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate()
  ).padStart(2, '0')}`
  return `${base}-${ymd}.${ext}`
}

/** RFC 5987 Content-Disposition: ASCII fallback + UTF-8 filename*. */
function contentDisposition(filename, fallbackName) {
  return `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

module.exports = {
  escapeHtml,
  reportTitle,
  sourceUrl,
  toMarkdown,
  mdToHtml,
  toWordHtml,
  safeFilename,
  contentDisposition
}
