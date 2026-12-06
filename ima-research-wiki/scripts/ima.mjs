import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hash, readJson, saveJson } from './core.mjs'
import { topicMarkdown, topicVersions } from './view.mjs'

const origin = 'https://ima.qq.com'
const prefix = 'openapi/note/v1/'

async function credential(variables, name) {
  for (const key of variables) {
    if (process.env[key]?.trim()) return process.env[key].trim()
  }
  return (await readFile(path.join(homedir(), '.config', 'ima', name), 'utf8')
    .catch(error => {
      if (error.code !== 'ENOENT') throw error
      return ''
    })).trim()
}

export async function officialApi(helper) {
  if (helper) {
    return async (endpoint, body) => {
      const runner = fileURLToPath(new URL('./ima-helper-runner.mjs', import.meta.url))
      const result = await runHelper(runner, { moduleFile: path.resolve(helper), endpoint, body })
      if (result.error) throw Error(result.error)
      return check(result.response, endpoint)
    }
  }
  const id = await credential(['IMA_OPENAPI_CLIENTID', 'IMA_CLIENT_ID'], 'client_id')
  const key = await credential(['IMA_OPENAPI_APIKEY', 'IMA_API_KEY'], 'api_key')
  if (!id || !key) throw Error('未找到 ima API 凭证。')
  return async (endpoint, body) => {
    const response = await fetch(origin + '/' + endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'content-type': 'application/json', 'ima-openapi-clientid': id, 'ima-openapi-apikey': key },
      body: JSON.stringify(body)
    }).catch(() => { throw Error(endpoint + ' · 网络不可用、超时或官方 API 返回重定向。') })
    if (!response.ok) throw Error(endpoint + ' · HTTP ' + response.status)
    return check(await response.json(), endpoint)
  }
}

function runHelper(file, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { windowsHide: true, shell: false,
      timeout: 45000, stdio: ['pipe', 'pipe', 'ignore'] })
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      output += chunk
      if (output.length > 8 * 1024 * 1024) {
        child.kill()
        reject(Error('官方 ima 响应超出读取上限。'))
      }
    })
    child.on('error', () => reject(Error('无法启动官方 ima-skill。')))
    child.stdin.on('error', () => reject(Error('无法连接官方 ima-skill。')))
    child.on('close', code => {
      if (code !== 0) return reject(Error('官方 ima-skill 超时或退出。'))
      try { resolve(JSON.parse(output.trim().split('\n').at(-1))) } catch {
        reject(Error('官方 ima-skill 未返回可解析的结果。'))
      }
    })
    child.stdin.end(JSON.stringify(input), 'utf8')
  })
}

function check(response, endpoint) {
  if (response?.code !== 0 || !response.data || typeof response.data !== 'object') {
    const code = Number.isInteger(response?.code) ? response.code : '未知'
    throw Error(endpoint + ' · API 状态 ' + code)
  }
  return response.data
}

export async function syncNotes(root, folder, api) {
  if (!folder) throw Error('请用 --folder 指定来源笔记本。')
  const rosterFile = path.join(root, 'ima-roster.json')
  const roster = await readJson(rosterFile, null)
  if (roster && roster.folder !== folder) throw Error('此数据目录已关联另一个来源笔记本。请使用独立的数据目录。')
  let cursor = ''
  const seen = new Set()
  const noteIds = new Set()
  const collected = new Map()
  let ignored = 0
  for (let page = 0; page < 100; page++) {
    const list = await api(prefix + 'list_note', { folder_id: folder, cursor, sort_type: 0, limit: 20 })
    if (!Array.isArray(list.note_book_list) || typeof list.is_end !== 'boolean')
      throw Error('ima 笔记列表响应格式与预期不符。')
    for (const note of list.note_book_list) {
      if (!note.note_id || typeof note.title !== 'string' || noteIds.has(note.note_id)) continue
      noteIds.add(note.note_id)
      const data = await api(prefix + 'get_doc_content', { note_id: note.note_id, target_content_format: 0 })
      if (typeof data.content !== 'string' || !data.content.trim()) {
        ignored++
        continue
      }
      if (data.content.includes('科研Wiki发布编号 ')) {
        ignored++
        continue
      }
      collected.set('ima-' + hash(note.note_id).slice(0, 24) + '.json', {
        title: note.title, text: data.content, access: 'note', noteId: note.note_id
      })
    }
    if (list.is_end) {
      for (const [file, value] of collected)
        await saveJson(path.join(root, 'inbox', file), value)
      await saveJson(rosterFile, { folder, files: [...collected.keys()] })
      return { written: collected.size, ignored }
    }
    if (typeof list.next_cursor !== 'string' || !list.next_cursor || seen.has(list.next_cursor))
      throw Error('ima 未返回有效的新游标，同步已停止。')
    seen.add(list.next_cursor)
    cursor = list.next_cursor
  }
  throw Error('超过一次同步的分页上限。请缩小来源笔记本范围。')
}

export async function publish(root, state, api, { topic, markdown, note, folder }) {
  if (Boolean(note) === Boolean(folder))
    throw Error('发布时必须指定一个目标，--note 追加或 --folder 新建。')
  const dest = (note ? 'note:' + note : 'folder:' + folder) + '\n' + topic
  const key = hash(dest)
  const revision = hash(markdown)
  const previous = state.publications[key]
  if (previous?.pending) {
    if (note) {
      const data = await api(prefix + 'get_doc_content', { note_id: note, target_content_format: 0 })
      const marker = '科研Wiki发布编号 ' + previous.revision.slice(0, 12)
      if (typeof data.content === 'string' && data.content.includes(marker)) {
        state.publications[key] = { ...previous, pending: false, note }
        await saveJson(path.join(root, 'state.json'), state)
        return { note_id: note, reconciled: true }
      }
    }
    throw Error('上一次写入结果未确认。请到 ima 核对，避免自动重复写入。')
  }
  if (previous?.revision === revision) return { note_id: previous.note, skipped: true }
  if (!note && previous?.note)
    throw Error('此主题已创建过 ima 笔记。请确认既有笔记 ID 后用 --note 追加。')
  const tracer = '科研Wiki发布编号 ' + revision.slice(0, 12)
  const existing = note ? await api(prefix + 'get_doc_content', {
    note_id: note, target_content_format: 0
  }) : null
  if (existing) {
    if (typeof existing.content !== 'string') throw Error('未能读取目标笔记进行发布前检查。')
    if (existing.content.includes(tracer)) return { note_id: note, skipped: true }
  }
  const versions = topicVersions(state, topic)
  state.publications[key] = { revision, versions, pending: true }
  await saveJson(path.join(root, 'state.json'), state)
  const delta = note && previous?.versions && Object.keys(versions).length ?
    topicMarkdown(state, topic, previous.versions) : markdown
  const content = delta.trim() + '\n\n' + tracer + '\n'
  const response = note ? await api(prefix + 'append_doc', {
    note_id: note, content_format: 1, content: '\n' + content.replace(/^# /, '## 更新 · ')
  }) : await api(prefix + 'import_doc', { folder_id: folder, content_format: 1, content })
  if (typeof response.note_id !== 'string' || !response.note_id || (note && response.note_id !== note))
    throw Error('返回的 ima 笔记 ID 与预期不符，请手动核对。')
  state.publications[key] = { revision, versions, pending: false, note: response.note_id }
  if (!note) state.publications[hash('note:' + response.note_id + '\n' + topic)] = state.publications[key]
  await saveJson(path.join(root, 'state.json'), state)
  return { note_id: response.note_id }
}
