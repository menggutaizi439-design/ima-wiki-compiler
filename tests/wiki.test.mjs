import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readJson, hash, listSources, loadState, saveJson, withLock } from '../ima-research-wiki/scripts/core.mjs'
import { publish, syncNotes } from '../ima-research-wiki/scripts/ima.mjs'

const cli = path.resolve('ima-research-wiki/scripts/wiki.mjs')
const runner = (root, args) => execFileSync(process.execPath, [cli, ...args, '--root', root], { encoding: 'utf8', stdio: 'pipe' })
async function sandbox(t) {
  const root = await mkdtemp(path.join(tmpdir(), '科研 wiki '))
  t.after(() => rm(root, { recursive: true, force: true }))
  runner(root, ['init'])
  return root
}

test('CLI 拒绝失效计划和伪引文，更新主题并保留旧来源', async t => {
  const root = await sandbox(t)
  const source = path.join(root, 'inbox', '论文.md')
  const result = path.join(root, 'result.json')
  const body = '本例使用合成面板数据，专利申请数量上升，引用次数变化不显著。'
  const put = async (quote, current) => saveJson(result, { items: [{
    id: current.id, version: current.version, topic: '研发与创新', tags: ['度量'],
    claims: [{ kind: 'result', statement: '记录论文报告的结果。', quote }], review: '合成笔记，仅用于自测。'
  }] })
  await writeFile(source, body)
  runner(root, ['plan'])
  const [before] = (await readJson(path.join(root, 'plan.json'))).items
  await put('本例并没有出现过这个伪造的引句。', before)
  assert.throws(() => runner(root, ['apply', '--result', result]), /找不到可核验/)
  await put(body, before)
  runner(root, ['apply', '--result', result])
  assert.match(await readFile(path.join(root, 'index.html'), 'utf8'), /研发与创新/)
  assert.match(runner(root, ['run']), /"updated":0/)
  const newer = '在复核后的模拟样本中，引用次数变化仍无法精确估计。'
  await writeFile(source, newer)
  assert.match(runner(root, ['lint']), /已有新版/)
  assert.throws(() => runner(root, ['apply', '--result', result]), /资料已变化/)
  runner(root, ['plan'])
  const [after] = (await readJson(path.join(root, 'plan.json'))).items
  await put(newer, after)
  runner(root, ['apply', '--result', result])
  assert.equal((await readdir(path.join(root, 'sources'))).length, 2)
  assert.deepEqual(JSON.parse(runner(root, ['lint']).trim()).map(item => item.level), ['review'])
})

test('来源笔记本范围固定，移出的资料不会再次进入计划', async t => {
  const root = await sandbox(t)
  let notes = [{ note_id: 'note-1', title: '计划研究' }]
  const fake = async endpoint => endpoint.endsWith('list_note') ?
    { note_book_list: notes, is_end: true } : { content: '使用模拟内容验证同步范围与来源标识。' }
  await syncNotes(root, 'A', fake)
  const source = (await listSources(root)).sources[0]
  assert.equal(source.noteId, 'note-1')
  await assert.rejects(syncNotes(root, 'B', fake), /另一个来源笔记本/)
  notes = []
  await syncNotes(root, 'A', fake)
  assert.equal((await listSources(root)).sources.length, 0)
  assert.equal((await readdir(path.join(root, 'inbox'))).length, 1)
})

test('超时后读取写入编号，只在核实后解除待确认状态', async t => {
  const root = await sandbox(t)
  const state = await loadState(root)
  const markdown = '# 研究\n\n内容'
  const args = { topic: '研究', markdown, note: '目标' }
  let note = '旧内容'
  let mutations = 0
  const fake = async (endpoint, body) => {
    if (endpoint.endsWith('get_doc_content')) return { content: note }
    assert.match(endpoint, /append_doc$/)
    mutations++
    note += body.content
    throw Error('timeout')
  }
  await assert.rejects(publish(root, state, fake, args), /timeout/)
  assert.deepEqual(await publish(root, state, fake, args), { note_id: '目标', reconciled: true })
  assert.deepEqual(await publish(root, state, fake, args), { note_id: '目标', skipped: true })
  assert.equal(mutations, 1)
  assert.match(note, new RegExp(hash(markdown).slice(0, 12)))
})

test('拒绝并发改写', async t => {
  const root = await sandbox(t)
  await withLock(root, async () => {
    await assert.rejects(withLock(root, () => {}), /已有任务在运行/)
  })
  await withLock(root, () => {})
})

test('包可以安装到有中文和空格的目标路径，重复安装不覆盖', async t => {
  const root = await sandbox(t)
  const installer = path.resolve('ima-research-wiki/scripts/install.mjs')
  const install = () => execFileSync(process.execPath, [installer, root], { encoding: 'utf8', stdio: 'pipe' })
  const target = install().trim()
  assert.equal(path.basename(target), 'ima-research-wiki')
  assert.match(await readFile(path.join(target, 'SKILL.md'), 'utf8'), /name: ima-research-wiki/)
  assert.match(await readFile(path.join(target, 'agents', 'openai.yaml'), 'utf8'), /display_name: "IMA-Wiki编译器"/)
  assert.throws(install, /已有同名技能/)
})

test('同一主题下相同度量出现不同方向时要求人工复核', async t => {
  const root = await sandbox(t)
  const source = '这份合成资料记录企业申请数量的估计方向，仅用于测试。'
  for (const name of ['甲', '乙'])
    await writeFile(path.join(root, 'inbox', name + '.txt'), source)
  runner(root, ['plan'])
  const plan = await readJson(path.join(root, 'plan.json'))
  const output = path.join(root, 'review.json')
  await saveJson(output, { items: plan.items.map((item, index) => ({
    id: item.id, version: item.version, topic: '政策与创新', tags: ['申请量'],
    claims: [{ kind: 'result', quote: source, statement: '合成估计。', measure: '发明申请数量',
      direction: index ? 'increase' : 'decrease' }], review: '合成样例。'
  })) })
  runner(root, ['apply', '--result', output])
  assert.match(runner(root, ['lint']), /发明申请数量的报告方向有差异/)
})

test('从新建的 ima 导览继续追加时，只发布变动的资料', async t => {
  const root = await sandbox(t)
  const state = await loadState(root)
  const { topicMarkdown } = await import('../ima-research-wiki/scripts/view.mjs')
  state.entries.A = { id: 'A', version: '1', title: '不变的原始资料', topic: '主题', claims: [] }
  let content = ''
  let appended = ''
  const fake = async (endpoint, body) => {
    if (endpoint.endsWith('get_doc_content')) return { content }
    if (endpoint.endsWith('append_doc')) appended = body.content
    content += body.content
    return { note_id: 'N' }
  }
  await publish(root, state, fake, { topic: '主题', folder: 'F', markdown: topicMarkdown(state, '主题') })
  state.entries.B = { id: 'B', version: '1', title: '第二份资料', topic: '主题', claims: [] }
  await publish(root, state, fake, { topic: '主题', note: 'N', markdown: topicMarkdown(state, '主题') })
  assert.match(appended, /第二份资料/)
  assert.doesNotMatch(appended, /不变的原始资料/)
})

test('按共有标签和度量找候选，确认后才进入其他主题导览', async t => {
  const root = await sandbox(t)
  const body = '合成研究中用标准化测验记录短期知识水平的变化。'
  for (const name of ['资料甲', '资料乙', '资料丙'])
    await writeFile(path.join(root, 'inbox', name + '.txt'), body)
  runner(root, ['plan'])
  const plan = await readJson(path.join(root, 'plan.json'))
  const result = path.join(root, 'result.json')
  const labels = {
    '资料甲': { topic: '写作训练', tags: ['短期表现'], measure: '标准化测验' },
    '资料乙': { topic: '成绩度量', tags: ['独立方法'], measure: '标准化测验' },
    '资料丙': { topic: '学习比较', tags: ['短期表现'], measure: '' }
  }
  const items = plan.items.map(item => {
    const { topic, tags, measure } = labels[item.title]
    return { id: item.id, version: item.version, topic, tags, review: '合成段落。',
      claims: [{ kind: 'result', quote: body, statement: '合成结果。', measure, direction: '' }] }
  })
  await saveJson(result, { items })
  runner(root, ['apply', '--result', result])
  const inspect = () => JSON.parse(runner(root, ['impact', '--title', '资料甲']))
  assert.deepEqual(inspect().candidates, [
    { topic: '成绩度量', linked: false, sharedTags: [], sharedMeasures: ['标准化测验'] },
    { topic: '学习比较', linked: false, sharedTags: ['短期表现'], sharedMeasures: [] }
  ])
  assert.doesNotMatch(runner(root, ['export', '--topic', '成绩度量']), /资料甲/)
  assert.throws(() => runner(root, ['link', '--title', '资料甲', '--related', '不存在的主题']), /已存在/)
  const args = ['link', '--title', '资料甲', '--related', '成绩度量', '--related', '学习比较']
  runner(root, args)
  runner(root, args)
  for (const topic of ['成绩度量', '学习比较']) {
    const markdown = runner(root, ['export', '--topic', topic])
    assert.equal(markdown.match(/资料甲/g).length, 1)
  }
  assert.ok(inspect().candidates.every(candidate => candidate.linked))
  assert.equal((await readdir(path.join(root, 'sources'))).length, 3)
})
