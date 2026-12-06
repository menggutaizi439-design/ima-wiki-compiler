import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { paragraphsOf } from './evidence.mjs'

export const hash = value => createHash('sha256').update(value).digest('hex')
export const displayName = 'IMA-Wiki编译器'
export const canonical = value => String(value).normalize('NFC').replace(/\s+/gu, ' ').trim()
export const kinds = ['research-question', 'sample', 'measurement', 'method', 'result', 'limitation', 'hypothesis']
export const accesses = ['note', 'abstract', 'excerpt', 'full-text']
const directions = ['increase', 'decrease', 'no-clear-change', '']

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback
    throw error
  }
}

export async function atomic(file, data) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

export const saveJson = (file, data) => atomic(file, JSON.stringify(data, null, 2) + '\n')

export async function withLock(root, action) {
  await mkdir(root, { recursive: true, mode: 0o700 })
  const lock = path.join(root, '.wiki.lock')
  let handle
  try {
    handle = await open(lock, 'wx', 0o600)
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('已有任务在运行，或上次异常退出。确认进程已退出后再清理 .wiki.lock。')
    throw error
  }
  try {
    await handle.writeFile(String(process.pid))
    return await action()
  } finally {
    await handle.close()
    await rm(lock)
  }
}

export async function loadState(root) {
  const state = await readJson(path.join(root, 'state.json'), {
    schema: 1, entries: {}, updates: [], publications: {}
  })
  if (state.schema !== 1) throw Error('不能读取此版本的工作区。')
  state.relatedTopics ??= {}
  return state
}

export function topicNamesFor(state, entry) {
  return [...new Set([entry.topic, ...(state.relatedTopics?.[entry.id] ?? [])])]
}

export function recordsInTopic(state, topic) {
  return Object.values(state.entries).filter(entry => topicNamesFor(state, entry).includes(topic))
}

export function inspectImpact(state, { title, id }) {
  const records = Object.values(state.entries)
  const matches = records.filter(entry => id ? entry.id === id : entry.title === title)
  if (matches.length !== 1) throw Error('需要能唯一定位的资料标题或 --source-id。')
  const [source] = matches
  const terms = values => new Set(values.filter(Boolean).map(value => canonical(value).toLowerCase()))
  const sourceTags = terms(source.tags)
  const sourceMeasures = terms(source.claims.map(claim => claim.measure))
  const linked = new Set(topicNamesFor(state, source))
  const primaryTopics = new Set(records.map(entry => entry.topic))
  const candidates = []
  for (const name of primaryTopics) {
    if (name === source.topic) continue
    const entries = recordsInTopic(state, name).filter(entry => entry.id !== source.id)
    const measures = terms(entries.flatMap(entry => entry.claims.map(claim => claim.measure)))
    const tags = terms(entries.flatMap(entry => entry.tags))
    const sharedTags = [...sourceTags].filter(value => tags.has(value)).sort()
    const sharedMeasures = [...sourceMeasures].filter(value => measures.has(value)).sort()
    if (sharedTags.length || sharedMeasures.length || linked.has(name))
      candidates.push({ topic: name, linked: linked.has(name), sharedTags, sharedMeasures })
  }
  candidates.sort((a, b) => (b.sharedMeasures.length - a.sharedMeasures.length) ||
    (b.sharedTags.length - a.sharedTags.length) || a.topic.localeCompare(b.topic, 'zh'))
  return { source: { id: source.id, title: source.title, primaryTopic: source.topic }, candidates }
}

export async function linkTopics(root, state, id, topics) {
  const existing = new Set(Object.values(state.entries).map(entry => entry.topic))
  const source = state.entries[id]
  if (!source || !topics.length || topics.some(topic => !existing.has(topic) || topic === source.topic))
    throw Error('请为该资料选定一个或多个已存在的其他主题。')
  const linked = new Set([...(state.relatedTopics?.[id] ?? []), ...topics])
  state.relatedTopics ??= {}
  state.relatedTopics[id] = [...linked]
  await saveJson(path.join(root, 'state.json'), state)
  return state.relatedTopics[id]
}

export function safeUrl(value) {
  if (!value) return ''
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('来源链接须为无登录信息的 HTTPS URL。')
  return url.href
}

function sourceBody(item, text = item.text, noteId = item.noteId || '') {
  const body = { title: item.title.trim(), text: text.replace(/\r\n?/g, '\n'), access: item.access,
    url: safeUrl(item.url), doi: typeof item.doi === 'string' ? item.doi.trim().slice(0, 180) : '', noteId }
  if (item.format === 'pdf') {
    body.format = 'pdf'
    body.firstPage = Number.isSafeInteger(item.firstPage) && item.firstPage > 0 ? item.firstPage : 1
  }
  if (typeof item.mediaId === 'string' && item.mediaId) body.mediaId = item.mediaId.slice(0, 256)
  return body
}

export async function listSources(root) {
  const inbox = path.join(root, 'inbox')
  await mkdir(inbox, { recursive: true, mode: 0o700 })
  const roster = await readJson(path.join(root, 'ima-roster.json'), { files: [] })
  const currentNotes = new Set(roster.files)
  const knowledge = await readJson(path.join(root, 'kb-roster.json'), { files: [] })
  const currentMedia = new Set(knowledge.files)
  const sources = []
  const skipped = []
  for (const dirent of (await readdir(inbox, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!dirent.isFile() || !/\.(json|md|txt)$/i.test(dirent.name)) continue
    if (/^ima-[\da-f]{24}\.json$/u.test(dirent.name) && !currentNotes.has(dirent.name)) continue
    if (/^kb-[\da-f]{24}(?:-\d+)?\.json$/u.test(dirent.name) && !currentMedia.has(dirent.name)) continue
    const file = path.join(inbox, dirent.name)
    try {
      const input = await readFile(file)
      const text = new TextDecoder('utf-8', { fatal: true }).decode(input)
      const item = dirent.name.toLowerCase().endsWith('.json') ? JSON.parse(text) : {
        title: path.parse(dirent.name).name, text, access: 'note'
      }
      if (typeof item.title !== 'string' || !item.title.trim() || item.title.length > 300 ||
          typeof item.text !== 'string' || !item.text.trim() || item.text.length > 48000 ||
          !accesses.includes(item.access)) {
        throw Error('需要标题、资料类型及 1–48000 字符正文。长文请按章节拆分。')
      }
      const noteId = (currentNotes.has(dirent.name) || currentMedia.has(dirent.name)) &&
        typeof item.noteId === 'string' ? item.noteId : ''
      const body = sourceBody(item, item.text, noteId)
      sources.push({ id: hash(dirent.name).slice(0, 20), filename: dirent.name,
        version: hash(JSON.stringify(body)), ...body })
    } catch (error) {
      skipped.push({ file: dirent.name, reason: error instanceof SyntaxError ? 'JSON 格式不正确' : error.message })
    }
  }
  return { sources, skipped }
}

export function makePlan(state, sources, skipped, limit) {
  const items = sources.filter(source => state.entries[source.id]?.version !== source.version).slice(0, limit)
  const topics = [...new Set(Object.values(state.entries).flatMap(item => topicNamesFor(state, item)))].sort()
  return { schema: 1, topics, items, skipped }
}

const clean = (value, max, label) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error('无效字段 ' + label)
  return canonical(value)
}

export function validateResult(result, plan) {
  if (!Array.isArray(result?.items) || result.items.length !== plan.items.length)
    throw Error('整理结果必须覆盖本次批次的所有资料。')
  const remaining = new Map(plan.items.map(source => [source.id, source]))
  return result.items.map(item => {
    const source = remaining.get(item.id)
    if (!source || item.version !== source.version) throw Error('资料编号重复、已变更或不属于本次批次。')
    remaining.delete(item.id)
    const topic = clean(item.topic, 100, 'topic')
    if (!Array.isArray(item.tags) || item.tags.length > 8 || !Array.isArray(item.claims) || item.claims.length > 12)
      throw Error('标签或论点数量不符合格式。')
    const tags = [...new Set(item.tags.map(tag => clean(tag, 35, 'tag')))]
    const paragraphs = paragraphsOf(source.text, source.format === 'pdf', source.firstPage)
    const claims = item.claims.map(claim => {
      if (!kinds.includes(claim.kind)) throw Error('未知的论点类型。')
      const quote = clean(claim.quote, 650, 'quote')
      const statement = clean(claim.statement, 350, 'statement')
      const candidates = paragraphs.map((part, index) => ({ ...part, index }))
        .filter(part => canonical(part.text).includes(quote))
      if (quote.length < 12 || !candidates.length) throw Error('找不到可核验的原文引句，来源为 ' + source.filename)
      const locatorPage = claim.page ?? 0
      if (!Number.isSafeInteger(locatorPage) || locatorPage < 0) throw Error('PDF 页码需为正整数或 0。')
      const measure = claim.measure ? clean(claim.measure, 100, 'measure') : ''
      const direction = claim.direction ?? ''
      if (!directions.includes(direction) || (direction && (!measure || claim.kind !== 'result')))
        throw Error('效应方向只适用于附度量名的研究结果。')
      const anchor = claim.anchor ? clean(claim.anchor, 50, 'anchor') : ''
      if (anchor && !/^(?:表|图|附表|附图|table|fig(?:ure)?\.?)\s*[\dA-Z一二三四五六七八九十]+[.\-\dA-Za-z]*$/iu.test(anchor))
        throw Error('图表编号格式不符。')
      const eligible = candidates.filter(match => (!locatorPage || locatorPage === match.page) &&
        (!anchor || paragraphs.some((part, i) => (match.page ? part.page === match.page : i === match.index) &&
          canonical(part.text).includes(anchor))))
      if (!eligible.length) throw Error('证据和指定页码或图表编号不符。')
      if (new Set(eligible.map(part => part.page)).size > 1) throw Error('同一引文出现在多页，请注明页码或使用唯一引句。')
      const { page, index } = eligible[0]
      const paragraph = index + 1
      return { kind: claim.kind, statement, quote, paragraph, measure, direction,
        ...(page ? { page } : {}), ...(anchor ? { anchor } : {}) }
    })
    const review = item.review === '' ? '' : clean(item.review, 400, 'review')
    if ((!claims.length || source.access !== 'full-text') && !review)
      throw Error('需要说明资料的覆盖范围或无法提取论点的原因。')
    const { text, ...sourceMetadata } = source
    return { ...sourceMetadata, topic, tags, claims, review }
  })
}

export function snapshotName(source) {
  return source.id + '-' + source.version + '.txt'
}

export async function lint(root, state, current) {
  const findings = current.skipped.map(item => ({ level: 'error', text: item.file + ' · ' + item.reason }))
  const available = new Map(current.sources.map(source => [source.id, source]))
  const topics = new Map()
  const comparisons = new Map()
  for (const source of current.sources) {
    if (!state.entries[source.id]) findings.push({ level: 'review', text: source.title + ' · 尚未归入主题。' })
  }
  for (const record of Object.values(state.entries)) {
    const snapshot = path.join(root, 'sources', snapshotName(record))
    const original = await readFile(snapshot, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    const source = available.get(record.id)
    if (!source) findings.push({ level: 'review', text: record.title + ' · 原资料已离开收件箱，历史记录仍可查。' })
    if (source && source.version !== record.version)
      findings.push({ level: 'review', text: record.title + ' · 已有新版，等待重新整理。' })
    if (original === null) {
      findings.push({ level: 'error', text: record.title + ' · 来源快照缺失。' })
    } else {
      const version = hash(JSON.stringify(sourceBody(record, original)))
      if (version !== record.version)
        findings.push({ level: 'error', text: record.title + ' · 来源快照与记录的版本不一致。' })
      const paragraphs = paragraphsOf(original, record.format === 'pdf', record.firstPage)
      for (const claim of record.claims) {
        const part = paragraphs[claim.paragraph - 1]
        if (!canonical(part?.text ?? '').includes(claim.quote) || (part?.page && claim.page !== part.page))
          findings.push({ level: 'error', text: record.title + ' · 引文和来源段落不匹配。' })
      }
    }
    for (const topic of topicNamesFor(state, record)) {
      topics.set(topic, (topics.get(topic) ?? 0) + 1)
      for (const claim of record.claims.filter(claim => claim.direction)) {
        const key = topic + '\u0000' + claim.measure
        const bucket = comparisons.get(key) ?? new Map()
        bucket.set(record.id, { direction: claim.direction, title: record.title })
        comparisons.set(key, bucket)
      }
    }
  }
  for (const [topic, count] of topics) {
    if (count === 1) findings.push({ level: 'review', text: topic + ' · 目前只有一份来源。' })
  }
  for (const [key, matches] of comparisons) {
    const [topic, measure] = key.split('\u0000')
    const reports = [...matches.values()]
    if (new Set(reports.map(item => item.direction)).size > 1)
      findings.push({ level: 'review', text: topic + ' · ' + measure + '的报告方向有差异，请比较样本、时期和度量。' +
        reports.map(item => item.title).join('、') })
  }
  return findings
}

export async function commit(root, state, plan, result) {
  const entries = validateResult(result, plan)
  await mkdir(path.join(root, 'sources'), { recursive: true, mode: 0o700 })
  for (const item of plan.items)
    await atomic(path.join(root, 'sources', snapshotName(item)), item.text)
  for (const entry of entries) {
    const before = state.entries[entry.id]
    state.entries[entry.id] = entry
    state.updates.push({ date: new Date().toISOString(), id: entry.id, version: entry.version,
      ...(before ? { previous: before.version } : {}) })
  }
  await saveJson(path.join(root, 'state.json'), state)
}
