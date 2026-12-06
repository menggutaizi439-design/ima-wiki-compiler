import path from 'node:path'
import { canonical, lint, listSources, readJson, topicNamesFor } from './core.mjs'
import { browseKnowledge, pages, wikiApi } from './library.mjs'

export async function inspectHealth(root, state, maxAgeDays = 180, now = new Date()) {
  if (!Number.isInteger(maxAgeDays) || maxAgeDays < 1 || maxAgeDays > 3650)
    throw Error('复核周期须在 1–3650 天内。')
  const current = await listSources(root)
  const findings = await lint(root, state, current)
  const groups = { structure: [], conflicts: [], isolated: [], stale: [] }
  for (const item of findings) {
    const group = item.text.includes('报告方向有差异') ? 'conflicts' :
      /尚未归入主题|只有一份来源/.test(item.text) ? 'isolated' :
        /已有新版|原资料已离开/.test(item.text) ? 'stale' : 'structure'
    groups[group].push(item)
  }
  const records = Object.values(state.entries)
  const newest = new Map((state.updates ?? []).map(item => [item.id, item.date]))
  const sourcesByDoi = new Map()
  for (const record of records) {
    const time = Date.parse(newest.get(record.id))
    if (Number.isFinite(time) && now.getTime() - time >= maxAgeDays * 86400000) {
      groups.stale.push({ level: 'review', text: record.title + ' · 已超过 ' + maxAgeDays + ' 天，建议复核版本及状态。' })
    }
    if (record.doi) {
      const doi = canonical(record.doi).toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '')
      const sameDoi = sourcesByDoi.get(doi) ?? []
      sameDoi.push(record.title)
      sourcesByDoi.set(doi, sameDoi)
    }
  }
  for (const [doi, titles] of sourcesByDoi) {
    if (titles.length > 1) groups.structure.push({ level: 'review', text: doi + ' · 同 DOI 的资料：' + titles.join('、') + '。请区分版本或章节。' })
  }
  const referenced = new Map()
  for (const record of records) {
    for (const topic of topicNamesFor(state, record)) {
      if (!referenced.has(topic)) referenced.set(topic, new Set())
      for (const tag of record.tags) referenced.get(topic).add(canonical(tag).toLowerCase())
    }
  }
  for (const [topic, tags] of referenced) {
    if ([...referenced].some(([name, labels]) => name !== topic && [...tags].some(tag => labels.has(tag)))) continue
    groups.isolated.push({ level: 'review', text: topic + ' · 未找到有共同标签的其他导览，复核是否需要互链。' })
  }
  const roster = await readJson(path.join(root, 'kb-roster.json'), { rows: [], issues: [] })
  for (const issue of roster.issues ?? [])
    groups.structure.push({ level: 'review', text: issue.title + ' · 同步时正文未能读取。' })
  for (const row of (roster.rows ?? []).filter(row => row.folderId)) {
    if (!roster.rows.some(child => child.folder === row.folderId))
      groups.structure.push({ level: 'review', text: row.title + ' · 最近一次目录扫描未发现子项。' })
  }
  return { checkedAt: now.toISOString(), maxAgeDays, groups }
}

export async function createKnowledgeBase(api, name, shared = false) {
  return api(wikiApi + 'create_knowledge_base', { name, type: shared ? 'KBT_SHARED_KB' : 'KBT_MINE_KB' })
}

export async function createKnowledgeFolder(api, kb, folder, name) {
  const current = await browseKnowledge(api, kb, folder)
  const found = current.find(row => row.folderId && canonical(row.title) === canonical(name))
  if (found) return { folderId: found.folderId, reused: true }
  await api(wikiApi + 'create_folder', {
    knowledge_base_id: kb, name, ...(folder ? { folder_id: folder } : {})
  })
  const created = (await browseKnowledge(api, kb, folder)).find(row => row.folderId && canonical(row.title) === canonical(name))
  if (!created) throw Error('ima 返回了写入响应，但目标位置暂未读到新文件夹。请核对后再重试。')
  return { folderId: created.folderId, reused: false }
}

export async function moveMedia(api, kb, mediaId, sourceFolder, destinationFolder, destinationKb = kb) {
  const source = sourceFolder || ''
  const destination = destinationFolder || ''
  if (kb === destinationKb && source === destination) throw Error('来源和目标目录必须不同。')
  const [before, target] = await Promise.all([
    browseKnowledge(api, kb, source), browseKnowledge(api, destinationKb, destination)
  ])
  if (!before.some(row => row.mediaId === mediaId)) {
    if (target.some(row => row.mediaId === mediaId)) return { verified: true, skipped: true }
    throw Error('所选条目不在指定来源目录。')
  }
  if (target.some(row => row.mediaId === mediaId)) throw Error('目标已包含同编号条目，请先明确保留位置。')
  const response = await api(wikiApi + 'move_knowledge', { src_knowledge_base_id: kb,
    dst_knowledge_base_id: destinationKb, ...(destination ? { dst_folder_id: destination } : {}),
    infos: [{ media_id: mediaId }] })
  const code = response.move_results?.[mediaId]?.ret_code
  if (typeof code === 'number' && code !== 0) throw Error('ima 拒绝移动此条目（' + code + '）。')
  const [remaining, visible] = await Promise.all([
    browseKnowledge(api, kb, source), browseKnowledge(api, destinationKb, destination)
  ])
  if (remaining.some(row => row.mediaId === mediaId) || !visible.some(row => row.mediaId === mediaId))
    throw Error('ima 返回了移动响应，目录回读未确认成功。请保留当前状态并核对。')
  return { verified: true, skipped: false, mediaId }
}

export async function listTags(api, kb, keyword) {
  const entries = await pages(api, wikiApi + 'tag_list', {
    knowledge_base_id: kb, limit: 100, ...(keyword ? { keyword } : {})
  }, 'items', true)
  if (entries.some(entry => typeof entry.tag_name !== 'string')) throw Error('ima 返回了无法识别的标签。')
  return [...new Set(entries.map(entry => entry.tag_name))]
}

export async function changeMediaTag(api, kb, folder, mediaId, tag, add) {
  const media = (await browseKnowledge(api, kb, folder)).find(entry => entry.mediaId === mediaId)
  if (!media) throw Error('未在指定文件夹找到此条目。')
  const hasTag = async () => (await pages(api, wikiApi + 'get_knowledge_list', {
    knowledge_base_id: kb, ...(folder ? { folder_id: folder } : {}), tags: [tag], limit: 50
  }, 'knowledge_list')).some(item => {
    const row = item.knowledge_info ?? item
    return row.media_id === mediaId && (row.tags ?? item.tags)?.includes(tag)
  })
  if ((media.tags ? media.tags.includes(tag) : await hasTag()) === add) return { verified: true, skipped: true }
  await api(wikiApi + (add ? 'tag_add' : 'tag_remove'), {
    knowledge_base_id: kb, item_id: mediaId, item_name: media.title, tag_name: tag
  })
  if (await hasTag() !== add) throw Error('未能通过目录回读确认标签关联变更。')
  return { verified: true, skipped: false }
}

export async function changeKnowledgeTag(api, kb, tag, replacement) {
  if (tag === replacement) throw Error('新旧标签必须不同。')
  const before = await listTags(api, kb)
  if (!before.includes(tag)) {
    if (replacement && !before.includes(replacement)) throw Error('未找到待改名的标签。')
    return { verified: true, skipped: true }
  }
  if (replacement && before.includes(replacement)) throw Error('新标签已存在，请先处理同名标签。')
  if (replacement) await api(wikiApi + 'tag_rename', {
    knowledge_base_id: kb, old_tag_name: tag, new_tag_name: replacement
  })
  else await api(wikiApi + 'tag_delete', { knowledge_base_id: kb, tag_name: tag })
  const after = await listTags(api, kb)
  if (after.includes(tag) || (replacement && !after.includes(replacement)))
    throw Error('未能通过标签列表回读确认变更。')
  return { verified: true, skipped: false }
}
