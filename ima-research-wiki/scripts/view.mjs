import { displayName, hash, recordsInTopic, snapshotName, topicNamesFor } from './core.mjs'
import { labelFor } from './evidence.mjs'

const h = value => String(value).replace(/[&<>"']/gu, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
const forms = { 'research-question': '研究问题', sample: '样本与时期', measurement: '变量或指标',
  method: '研究设计', result: '报告的结果',
  limitation: '局限', hypothesis: '待验证推断' }
const access = { note: '笔记', abstract: '摘要', excerpt: '原文节选', 'full-text': '全文资料' }

const answersInTopic = (state, topic) => Object.values(state.answers ?? {}).filter(answer => answer.topic === topic)

export function topicVersions(state, topic) {
  return Object.fromEntries([
    ...recordsInTopic(state, topic).map(({ id, version }) => [id, version]),
    ...answersInTopic(state, topic).map(({ id }) => ['answer:' + id, id])
  ])
}

function group(state, entries) {
  const topics = [...new Set(entries.flatMap(entry => topicNamesFor(state, entry)))].sort((a, b) => a.localeCompare(b, 'zh'))
  return topics.map(topic => [topic, recordsInTopic(state, topic)])
}

export function render(state, findings) {
  const entries = Object.values(state.entries)
  const all = group(state, entries)
  const sections = all.map(([topic, records], i) => {
    const content = records.map(record => {
      const claims = record.claims.map(claim => '<li><span>' + h(forms[claim.kind]) + '</span> ' +
        h(claim.statement) + '<details><summary>证据 · ' + h(labelFor(claim)) + '</summary><blockquote>' +
        h(claim.quote) + '</blockquote></details></li>').join('')
      const links = '<a href="sources/' + snapshotName(record) + '">来源快照</a>' +
        (record.url ? ' · <a href="' + h(record.url) + '">原始网页</a>' : '') +
        (record.noteId ? ' · ima 笔记 ' + h(record.noteId) : '')
      const tags = record.tags.map(tag => '<span>' + h(tag) + '</span>').join('')
      return '<article><h3>' + h(record.title) + '</h3><p class="meta">' + access[record.access] + ' · ' + links +
        '</p>' + (tags ? '<p class="tags">' + tags + '</p>' : '') +
        (record.review ? '<p class="review">' + h(record.review) + '</p>' : '') +
        (claims ? '<ul class="claims">' + claims + '</ul>' : '') + '</article>'
    }).join('')
    const related = all.map(([name, other], j) => i !== j &&
      other.some(entry => records.some(record => record.tags.some(tag => entry.tags.includes(tag)))) ?
      '<a href="#topic-' + j + '">' + h(name) + '</a>' : '').filter(Boolean)
    const answers = answersInTopic(state, topic).map(answer => '<article><h3>问答 · ' + h(answer.question) +
      '</h3><ul class="claims">' + answer.claims.map(claim => '<li>' + h(claim.text) +
        claim.citations.map(citation => '<details><summary>' + h(citation.title + ' · ' + citation.locator) +
          '</summary><blockquote>' + h(citation.quote) + '</blockquote><a href="sources/' +
          h(snapshotName({ id: citation.sourceId, version: citation.version })) + '">来源快照</a></details>').join('') +
        '</li>').join('') + '</ul></article>').join('')
    return '<section id="topic-' + i + '"><h2>' + h(topic) + '</h2>' +
      (related.length ? '<p class="meta">相关主题 · ' + related.join(' · ') + '</p>' : '') + content + answers + '</section>'
  }).join('')
  const nav = all.map(([topic, records], i) => '<a href="#topic-' + i + '">' + h(topic) +
    ' <small>' + records.length + '</small></a>').join('')
  const health = findings.map(item => '<li>' + h(item.text) + '</li>').join('')
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\';">' +
    '<title>' + displayName + '</title><style>' +
    ':root{color-scheme:light;font:16px/1.65 system-ui,sans-serif;color:#233232;background:#f5f5ee}' +
    '*{box-sizing:border-box}body{margin:0}header{padding:34px max(6vw,20px);background:#123932;color:#fff}' +
    'header h1{margin:0;font-size:clamp(30px,5vw,48px)}header p{margin:4px 0 0;color:#d9e9e4}' +
    '.layout{display:grid;grid-template-columns:240px minmax(0,1fr);gap:42px;max-width:1210px;margin:0 auto;padding:36px 28px}' +
    'nav{align-self:start;position:sticky;top:20px}nav a{display:block;padding:7px 0;overflow-wrap:anywhere}nav small{color:#4d6760}' +
    'main{min-width:0}section{margin:0 0 42px;scroll-margin-top:16px}h2,h3{overflow-wrap:anywhere;line-height:1.35}' +
    'h2{font-size:26px;margin:0 0 14px}h3{margin:0}article{background:#fff;border:1px solid #dce6df;border-radius:12px;padding:20px 24px;margin:12px 0}' +
    'a{color:#136050}a:hover{text-decoration-thickness:2px}.meta{font-size:.9rem;color:#4f6860;margin:5px 0}' +
    '.tags span,.claims span{background:#e9f1eb;color:#235646;border-radius:5px;padding:1px 6px;font-size:.82em;margin-right:5px}' +
    '.claims{padding-left:20px}.claims li{margin:.65rem 0}summary{cursor:pointer;color:#325e54;font-size:.91rem}' +
    'blockquote{margin:8px 0;padding-left:12px;border-left:2px solid #9abdae;overflow-wrap:anywhere}' +
    '.review{border-left:3px solid #a16429;padding-left:10px;color:#674a24}.health{background:#f3ead9;padding:14px 20px;border-radius:10px}' +
    '@media(max-width:700px){.layout{display:block;padding:20px 16px}nav{position:static;margin-bottom:24px}article{padding:16px}}' +
    '</style><body><header><h1>' + displayName + '</h1><p>' + all.length + ' 个主题 · ' + entries.length +
    ' 份资料</p></header><div class="layout"><nav aria-label="主题目录"><strong>主题目录</strong>' + nav +
    '</nav><main>' + (sections || '<p>整理第一批资料后，主题和引文会显示在这里。</p>') +
    (health ? '<details class="health"><summary>资料体检 · ' + findings.length + ' 项待检查</summary><ul>' + health +
      '</ul></details>' : '') + '</main></div></body></html>'
}

export function topicMarkdown(state, topic, knownVersions = {}) {
  const records = recordsInTopic(state, topic)
  if (!records.length) throw Error('找不到该主题。')
  const { changed, moved } = topicDelta(records, knownVersions)
  const text = value => String(value).replace(/[\[\]()<>\x60*_\\]/g, '\\$&')
  const answers = answersInTopic(state, topic).filter(answer => !knownVersions['answer:' + answer.id])
    .map(answer => '\n\n## 问答 · ' + text(answer.question) + '\n\n' + answer.claims.map(claim =>
      '- ' + text(claim.text) + '\n' + claim.citations.map(citation => '  - ' + text(citation.title + ' · ' + citation.locator) +
        '：' + text(citation.quote)).join('\n')).join('\n')).join('')
  return '# ' + text(topic) + '\n\n' + changed.map(record =>
    '## ' + text(record.title) + '\n\n- 资料范围：' + access[record.access] +
    (record.url ? '\n- 来源：' + record.url : '') + (record.doi ? '\n- DOI：' + text(record.doi) : '') +
    (record.noteId ? '\n- ima 笔记：' + text(record.noteId) : '') +
    (record.review ? '\n- 待核查：' + text(record.review) : '') + '\n\n' + record.claims.map(claim =>
      '- **' + forms[claim.kind] + '**　' + text(claim.statement) + '\n  - ' + text(labelFor(claim)) +
      '：' + text(claim.quote)).join('\n')).join('\n\n') +
    (moved.length ? '\n\n- 有 ' + moved.length + ' 份此前发布的资料已移出本地主题。旧段落请按新范围理解。' : '') + answers + '\n'
}

function topicDelta(records, knownVersions) {
  const ids = new Set(records.map(record => record.id))
  return { changed: records.filter(record => knownVersions[record.id] !== record.version),
    moved: Object.keys(knownVersions).filter(id => !id.startsWith('answer:') && !ids.has(id)) }
}

export function topicFrontmatter(state, topic) {
  const records = recordsInTopic(state, topic)
  const ids = new Set(records.map(record => record.id))
  const updates = state.updates.filter(update => ids.has(update.id))
  const dates = updates.map(item => item.date).sort()
  const markdown = topicMarkdown(state, topic)
  const pairs = {
    title: topic, type: 'guide', schema_version: 1, revision: hash(markdown).slice(0, 12),
    created: dates[0] ?? null, updated: dates.at(-1) ?? null,
    sources: records.map(record => ({ id: record.id, title: record.title, version: record.version,
      access: record.access, url: record.url || null })),
    related_guides: [...new Set(records.flatMap(record => topicNamesFor(state, record)))].filter(name => name !== topic),
    changelog: updates
  }
  return '---\n' + Object.entries(pairs).map(([key, value]) => key + ': ' + JSON.stringify(value)).join('\n') +
    '\n---\n\n' + markdown
}
