import { createHash, createHmac } from 'node:crypto'
import { mkdir, open } from 'node:fs/promises'
import path from 'node:path'
import { hash, readJson, safeUrl, saveJson } from './core.mjs'
import { decodeText, pdfText, splitPdf, webpageText } from './evidence.mjs'

export const wikiApi = 'openapi/wiki/v1/'
export const noteApi = 'openapi/note/v1/'
const maxRead = 24 * 1024 * 1024

export async function pages(api, route, payload, field, omitFirstCursor = false) {
  let cursor = payload.cursor ?? ''
  const result = []
  const seen = new Set([cursor])
  for (let count = 0; count < 200; count++) {
    const data = await api(route, omitFirstCursor && !cursor ? payload : { ...payload, cursor })
    if (!Array.isArray(data[field]) || typeof data.is_end !== 'boolean') throw Error(route + ' 返回了无法识别的分页结果。')
    result.push(...data[field])
    if (data.is_end) return result
    if (typeof data.next_cursor !== 'string' || seen.has(data.next_cursor)) throw Error(route + ' 游标重复或缺失。')
    cursor = data.next_cursor
    seen.add(cursor)
  }
  throw Error('分页超过范围，请缩小检索或同步范围。')
}

export function readBases(api, addable = false, query = '') {
  return addable ? pages(api, wikiApi + 'get_addable_knowledge_base_list', { limit: 20 }, 'addable_knowledge_base_list') :
    pages(api, wikiApi + 'search_knowledge_base', { query, limit: 20 }, 'info_list')
}

const scoped = (kb, folder) => ({ knowledge_base_id: kb, ...(folder ? { folder_id: folder } : {}) })

export async function browseKnowledge(api, kb, folder, recursive = false) {
  const scopes = [folder ?? '']
  const visited = new Set()
  const records = new Map()
  for (const node of scopes) {
    if (visited.has(node)) continue
    if (visited.size >= 200) throw Error('文件夹超过 200 个，请缩小同步范围。')
    visited.add(node)
    const result = await pages(api, wikiApi + 'get_knowledge_list', { ...scoped(kb, node), limit: 50 }, 'knowledge_list')
    for (const item of result) {
      const row = item.folder_info ?? item.knowledge_info ?? item
      if (row.media_id && (row.title || item.title)) {
        const tags = row.tags ?? item.tags
        records.set('media:' + row.media_id, { mediaId: row.media_id, title: row.title || item.title, folder: node,
          ...(typeof row.media_type === 'number' ? { mediaType: row.media_type } : {}),
          ...(Array.isArray(tags) && tags.every(tag => typeof tag === 'string') ? { tags } : {}) })
      } else if (row.folder_id && row.folder_id !== node) {
        records.set('folder:' + row.folder_id, { folderId: row.folder_id, title: row.name || row.title, folder: node })
        if (recursive) scopes.push(row.folder_id)
      }
    }
  }
  return [...records.values()]
}

export async function searchKnowledge(api, kb, query) {
  return pages(api, wikiApi + 'search_knowledge', {
    knowledge_base_id: kb, query
  }, 'info_list')
}

function officialAsset(address) {
  const url = new URL(safeUrl(address))
  if (url.port || (url.hostname !== 'ima.qq.com' && !url.hostname.endsWith('.myqcloud.com')))
    throw Error('原文由外部站点提供，请获取正文后主动收录。')
  return url.href
}

export async function checkedDownload(address, extra = {}, fetcher = fetch) {
  const url = officialAsset(address)
  const headers = new Headers()
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (/^(authorization|range|referer|user-agent)$/i.test(key)) headers.set(key, value)
  }
  const response = await fetcher(url, { headers, redirect: 'error', signal: AbortSignal.timeout(45000) })
    .catch(() => { throw Error('原文下载失败，可能是链接过期、重定向或网络异常。') })
  if (!response.ok || !response.body) throw Error('原文下载 HTTP ' + response.status)
  if (Number(response.headers.get('content-length')) > maxRead) throw Error('原文件超过 24 MiB，请按需手动导出。')
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > maxRead) throw Error('原文件超过 24 MiB，请按需手动导出。')
    chunks.push(chunk)
  }
  return { bytes: Buffer.concat(chunks, size), type: response.headers.get('content-type') ?? '' }
}

export async function readMedia(api, id, { pdfTool, fetcher, detailsOnly = false } = {}) {
  const media = await api(wikiApi + 'get_media_info', { media_id: id })
  const noteId = media.notebook_ext_info?.notebook_id
  if (media.media_type === 11 && noteId) {
    const data = detailsOnly ? {} : await api(noteApi + 'get_doc_content', {
      note_id: noteId, target_content_format: 0
    })
    return { mediaType: 11, noteId, ...(typeof data.content === 'string' ? { text: data.content } : {}) }
  }
  const url = media.url_info?.url
  if (!url) throw Error('ima 暂未返回原文入口。')
  if (detailsOnly) return { mediaType: media.media_type, hasDownload: true }
  const { bytes, type } = await checkedDownload(url, media.url_info.headers, fetcher)
  if (media.media_type === 1 || /^application\/pdf/i.test(type)) {
    return { mediaType: 1, format: 'pdf', parts: splitPdf(await pdfText(bytes, pdfTool)) }
  }
  if ([7, 13].includes(media.media_type) || /^text\/(plain|markdown|csv)/i.test(type)) {
    return { mediaType: media.media_type, text: decodeText(bytes) }
  }
  if ([2, 6, 20].includes(media.media_type) || /^text\/html/i.test(type)) {
    return { mediaType: media.media_type, text: webpageText(decodeText(bytes)), format: 'web' }
  }
  throw Error('此格式可用原文件下载功能，请提取相关页或表格后收录正文。')
}

export async function saveMedia(api, id, destination, fetcher) {
  const data = await api(wikiApi + 'get_media_info', { media_id: id })
  if (!data.url_info?.url) throw Error('ima 暂未提供该条目的文件地址。')
  const { bytes } = await checkedDownload(data.url_info.url, data.url_info.headers, fetcher)
  const file = await open(destination, 'wx', 0o600)
  try { await file.writeFile(bytes) } finally { await file.close() }
  return { bytes: bytes.length, sha256: hash(bytes) }
}

export async function syncKnowledge(root, api, kb, folder, options = {}) {
  const scope = { kb, folder: folder ?? '' }
  const rosterPath = path.join(root, 'kb-roster.json')
  const prior = await readJson(rosterPath, null)
  if (prior && (prior.kb !== scope.kb || prior.folder !== scope.folder))
    throw Error('此工作区已关联另一个知识库或文件夹，请使用独立的数据目录。')
  const records = await browseKnowledge(api, kb, folder, true)
  const inbox = path.join(root, 'inbox')
  await mkdir(inbox, { recursive: true, mode: 0o700 })
  const files = []
  const issues = []
  for (const row of records.filter(item => item.mediaId)) {
    const stem = 'kb-' + hash(row.mediaId).slice(0, 24)
    try {
      const media = await readMedia(api, row.mediaId, options)
      const parts = media.parts ?? [{ text: media.text }]
      if (!parts.length || parts.some(item => !item.text?.trim() || item.text.length > 48000))
        throw Error('正文为空、超长或暂不可读取。')
      if (!media.parts && media.text.includes('科研Wiki发布编号 ')) continue
      for (const part of parts) {
        const local = stem + (media.parts ? '-' + part.firstPage : '') + '.json'
        const title = row.title + (parts.length > 1 ? '（起始页 ' + part.firstPage + '）' : '')
        await saveJson(path.join(inbox, local), {
          title, text: part.text, access: media.mediaType === 11 ? 'note' : 'excerpt',
          mediaId: row.mediaId, noteId: media.noteId, format: media.format, firstPage: part.firstPage
        })
        files.push(local)
      }
    } catch (error) {
      issues.push({ title: row.title, reason: error.message?.slice(0, 160) || '读取失败' })
      files.push(...(prior?.files ?? []).filter(file => file === stem + '.json' || file.startsWith(stem + '-')))
    }
  }
  await saveJson(rosterPath, { ...scope, files: [...new Set(files)], issues, rows: records })
  return { items: records.filter(row => row.mediaId).length, files: files.length, issues }
}

export async function importLinks(api, kb, folder, urls) {
  const valid = [...new Set(urls.map(safeUrl))]
  if (!valid.length || valid.length > 10 || valid.some(url => !url)) throw Error('每批需提供 1–10 个有效 HTTPS 链接。')
  const data = await api(wikiApi + 'import_urls', { ...scoped(kb, folder || kb), urls: valid })
  return valid.map(url => {
    const entry = data.results?.[url]
    return { url, success: entry?.ret_code === 0, code: entry?.ret_code ?? null,
      ...(entry?.media_id ? { mediaId: entry.media_id } : {}) }
  })
}

export async function addNoteToKnowledge(api, kb, folder, noteId, title) {
  return api(wikiApi + 'add_knowledge', { ...scoped(kb, folder),
    media_type: 11, title, note_info: { content_id: noteId } })
}

const formats = {
  pdf: [1, 'application/pdf', 'pdf'],
  doc: [3, 'application/msword', 'ole'], docx: [3, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'zip'],
  ppt: [4, 'application/vnd.ms-powerpoint', 'ole'], pptx: [4, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'zip'],
  xls: [5, 'application/vnd.ms-excel', 'ole'], xlsx: [5, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'zip'],
  csv: [5, 'text/csv', 'text'], md: [7, 'text/markdown', 'text'], txt: [13, 'text/plain', 'text'],
  xmind: [14, 'application/x-xmind', 'zip'], html: [20, 'text/html', 'text'], epub: [21, 'application/epub+zip', 'zip'],
  png: [9, 'image/png', 'png'], jpg: [9, 'image/jpeg', 'jpg'], jpeg: [9, 'image/jpeg', 'jpg'], webp: [9, 'image/webp', 'webp'],
  mp3: [15, 'audio/mpeg', 'mp3'], m4a: [15, 'audio/mp4', 'mp4'], wav: [15, 'audio/wav', 'wav'],
  aac: [15, 'audio/aac', 'aac']
}

function matchesSignature(bytes, kind) {
  const hex = bytes.subarray(0, 12).toString('hex')
  const ascii = bytes.subarray(0, 12).toString('ascii')
  if (kind === 'text') return !decodeText(bytes).includes('\u0000')
  return {
    pdf: ascii.startsWith('%PDF-'), ole: hex.startsWith('d0cf11e0a1b11ae1'), zip: hex.startsWith('504b0304'),
    png: hex.startsWith('89504e470d0a1a0a'), jpg: hex.startsWith('ffd8ff'),
    webp: ascii.startsWith('RIFF') && ascii.slice(8) === 'WEBP',
    mp3: ascii.startsWith('ID3') || /^ff[ef][0-9a-f]/.test(hex), mp4: ascii.slice(4, 8) === 'ftyp',
    wav: ascii.startsWith('RIFF') && ascii.slice(8) === 'WAVE', aac: /^fff[019]/.test(hex)
  }[kind] === true
}

export function checkNames(api, kb, folder, names) {
  return api(wikiApi + 'check_repeated_names', { ...scoped(kb, folder), params: names })
}

export async function uploadFile(api, kb, folder, file, put = uploadCos) {
  const ext = path.extname(file).slice(1).toLowerCase()
  const format = Object.hasOwn(formats, ext) ? formats[ext] : undefined
  if (!format) throw Error('不支持该文件类型。')
  const [mediaType, contentType, kind] = format
  const handle = await open(file, 'r')
  let bytes
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size < 1 || stat.size > maxRead) throw Error('文件须为普通文件且小于等于 24 MiB。')
    bytes = await handle.readFile()
  } finally { await handle.close() }
  if (!bytes.length || bytes.length > maxRead || !matchesSignature(bytes, kind))
    throw Error('文件签名与扩展名不符或大小越界。')
  const basename = path.basename(file)
  const repeats = await checkNames(api, kb, folder, [{ name: basename, media_type: mediaType }])
  const check = repeats.results?.find(item => item.name === basename)
  if (check?.is_repeated !== false) throw Error(check?.is_repeated ? '目标已有同名文件。' : '未确认目标是否重名，上传已停止。')
  const created = await api(wikiApi + 'create_media', {
    knowledge_base_id: kb, file_name: basename, file_size: bytes.length, content_type: contentType, file_ext: ext
  })
  if (!created.media_id || !created.cos_credential?.cos_key) throw Error('未取得媒体编号和上传凭证。')
  await put(created.cos_credential, bytes, contentType)
  return api(wikiApi + 'add_knowledge', { ...scoped(kb, folder), media_id: created.media_id,
    media_type: mediaType, title: basename, file_info: {
      cos_key: created.cos_credential.cos_key, file_size: bytes.length, file_name: basename
    }
  })
}

async function uploadCos(cred, bytes, type) {
  if (!/^[a-z0-9-]+$/i.test(cred.bucket_name ?? '') || !/^[a-z0-9-]+$/i.test(cred.region ?? '') ||
    !cred.secret_id || !cred.secret_key || !cred.token || !cred.cos_key ||
    !Number.isSafeInteger(Number(cred.start_time)) || !Number.isSafeInteger(Number(cred.expired_time)))
    throw Error('COS 凭证字段不完整。')
  const host = cred.bucket_name + '.cos.' + cred.region + '.myqcloud.com'
  const parts = cred.cos_key.replace(/^\/+/, '').split('/')
  if (parts.some(part => part === '.' || part === '..')) throw Error('COS 对象路径无效。')
  const urlPath = '/' + parts.map(encodeURIComponent).join('/')
  const keyTime = cred.start_time + ';' + cred.expired_time
  const signingHeaders = 'content-length=' + bytes.length + '&host=' + host
  const sha = createHash('sha1').update('put\n' + urlPath + '\n\n' + signingHeaders + '\n').digest('hex')
  const key = createHmac('sha1', cred.secret_key).update(keyTime).digest('hex')
  const signature = createHmac('sha1', key).update('sha1\n' + keyTime + '\n' + sha + '\n').digest('hex')
  const authorization = 'q-sign-algorithm=sha1&q-ak=' + cred.secret_id + '&q-sign-time=' + keyTime +
    '&q-key-time=' + keyTime + '&q-header-list=content-length;host&q-url-param-list=&q-signature=' + signature
  const response = await fetch('https://' + host + urlPath, {
    method: 'PUT', body: bytes, redirect: 'error', signal: AbortSignal.timeout(180000),
    headers: { 'content-length': String(bytes.length), 'content-type': type,
      'x-cos-security-token': cred.token, authorization }
  }).catch(() => { throw Error('COS 上传失败，知识库条目未创建。') })
  if (!response.ok) throw Error('COS 上传 HTTP ' + response.status + '，未创建知识库条目。')
}
