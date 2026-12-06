import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export function paragraphsOf(text, paginated = false, firstPage = 1) {
  const pages = text.split('\f')
  return pages.flatMap((page, index) => page.split(/\n[ \t]*\n/u)
    .map(part => ({ text: part, page: paginated ? firstPage + index : undefined })))
}

export function labelFor(claim) {
  const page = claim.page ? 'PDF 第 ' + claim.page + ' 页 · ' : ''
  return page + '资料第 ' + claim.paragraph + ' 段' + (claim.anchor ? ' · ' + claim.anchor : '')
}

export async function pdfText(bytes, tool = 'pdftotext') {
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw Error('文件签名不是 PDF。')
  const folder = await mkdtemp(path.join(tmpdir(), 'ima-wiki-pdf-'))
  try {
    const file = path.join(folder, 'source.pdf')
    await writeFile(file, bytes, { mode: 0o600 })
    const { stdout } = await exec(tool, ['-enc', 'UTF-8', '-layout', file, '-'], {
      timeout: 60000, maxBuffer: 8 * 1024 * 1024, windowsHide: true
    }).catch(() => { throw Error('PDF 提取失败，请检查 pdftotext 或文件文本层。') })
    if (!stdout.trim()) throw Error('没有提取到文字，扫描件需要先 OCR 并核对页码。')
    return stdout
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

export function decodeText(bytes) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

export function webpageText(html) {
  const omit = /<(script|style|noscript|svg|nav|footer|header)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
  const main = /<(article|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/i.exec(html)?.[2] ?? html
  const blocks = /<\/(?:p|h[1-6]|li|tr|article|section|div|blockquote)>|<br\s*\/?>/gi
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return main.replace(/<!--[\s\S]*?-->/g, '').replace(omit, '').replace(blocks, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (full, key) => {
      if (key.startsWith('#')) {
        const hex = key[1].toLowerCase() === 'x'
        const code = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10)
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ?
          String.fromCodePoint(code) : full
      }
      return entities[key.toLowerCase()] ?? full
    }).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

export function splitPdf(text, limit = 45000) {
  const pages = text.split('\f')
  if (!pages.at(-1)?.trim()) pages.pop()
  if (pages.some(page => page.length > limit)) throw Error('单页文本超过处理上限，请按页内小节拆分。')
  const parts = []
  let start = 1
  let body = ''
  for (const [index, page] of pages.entries()) {
    if (body.length + page.length + 1 > limit) {
      if (body.trim()) parts.push({ text: body, firstPage: start })
      start = index + 1
      body = ''
    }
    body += page + '\f'
  }
  if (body.trim()) parts.push({ text: body, firstPage: start })
  return parts
}
