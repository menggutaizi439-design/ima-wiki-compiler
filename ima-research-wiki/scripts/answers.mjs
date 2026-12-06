import path from 'node:path'
import { canonical, hash, saveJson, snapshotName, topicNamesFor } from './core.mjs'
import { labelFor } from './evidence.mjs'

function tokens(value) {
  const words = canonical(value).toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\d]+/gu) ?? []
  return new Set(words.flatMap(word => {
    if (!/^\p{Script=Han}+$/u.test(word)) return word.length > 1 ? [word] : []
    if (word.length < 3) return [word]
    return Array.from({ length: word.length - 1 }, (_, index) => word.slice(index, index + 2))
  }))
}

export function citationFor(record, claim) {
  const id = hash(JSON.stringify([record.id, record.version, claim.kind, claim.paragraph, claim.quote, claim.statement]))
    .slice(0, 20)
  return { id, sourceId: record.id, version: record.version, title: record.title, kind: claim.kind,
    statement: claim.statement, quote: claim.quote, access: record.access,
    ...(record.url ? { url: record.url } : {}), ...(record.doi ? { doi: record.doi } : {}),
    ...(record.mediaId ? { mediaId: record.mediaId } : {}), ...(record.noteId ? { noteId: record.noteId } : {}),
    locator: labelFor(claim), ...(claim.page ? { page: claim.page } : {}),
    ...(claim.anchor ? { anchor: claim.anchor } : {}), snapshot: 'sources/' + snapshotName(record) }
}

export function askEvidence(state, question, { topic, limit = 8 } = {}) {
  const lookup = tokens(question)
  if (!lookup.size) throw Error('请提供含有可检索关键词的问题。')
  const matches = []
  for (const record of Object.values(state.entries)) {
    const topics = topicNamesFor(state, record)
    if (topic && !topics.includes(topic)) continue
    const context = new Set(tokens([record.title, ...topics, ...record.tags].join(' ')))
    for (const claim of record.claims) {
      const evidence = tokens([claim.statement, claim.measure, claim.quote].filter(Boolean).join(' '))
      let weight = 0
      for (const word of lookup) {
        if (evidence.has(word)) weight += 2
        if (context.has(word)) weight++
      }
      if (weight > 0) matches.push({ weight, topics, citation: citationFor(record, claim) })
    }
  }
  matches.sort((a, b) => (b.weight - a.weight) || a.citation.id.localeCompare(b.citation.id))
  return { question: canonical(question), mode: 'local-evidence', topic: topic || null,
    evidence: matches.slice(0, Math.max(1, Math.min(Number.isInteger(limit) ? limit : 8, 25)))
      .map(({ citation, topics }) => ({ ...citation, topics })),
    note: '仅返回匹配的证据。引用核对能确认原句与出处，结论仍需结合样本和识别策略。' }
}

export async function rememberAnswer(root, state, draft) {
  if (!draft || typeof draft.question !== 'string' || !draft.question.trim() || draft.question.length > 500 ||
    typeof draft.topic !== 'string' || !Object.values(state.entries).some(r => topicNamesFor(state, r).includes(draft.topic)) ||
    !Array.isArray(draft.claims) || draft.claims.length < 1 || draft.claims.length > 15)
    throw Error('问答草稿需要问题、已有主题和 1–15 条待保存论点。')
  const citations = new Map()
  for (const record of Object.values(state.entries)) {
    for (const claim of record.claims) {
      const citation = citationFor(record, claim)
      citations.set(citation.id, citation)
    }
  }
  const claims = draft.claims.map(claim => {
    if (typeof claim?.text !== 'string' || !claim.text.trim() || claim.text.length > 1000 ||
        !Array.isArray(claim.citations) || claim.citations.length < 1 || claim.citations.length > 8)
      throw Error('每条拟留存论点须附证据编号。')
    const resolved = [...new Set(claim.citations)].map(id => citations.get(id))
    if (resolved.some(item => !item)) throw Error('存在未知或已失效的证据编号，请用当前资料重新检索。')
    return { text: canonical(claim.text), citations: resolved }
  })
  const record = { question: canonical(draft.question), topic: draft.topic, claims }
  const key = hash(JSON.stringify(record)).slice(0, 20)
  state.answers ??= {}
  if (state.answers[key]) return { saved: false, id: key }
  state.answers[key] = { ...record, id: key, created: new Date().toISOString() }
  await saveJson(path.join(root, 'state.json'), state)
  return { saved: true, id: key }
}
