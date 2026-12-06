import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readJson, saveJson } from '../ima-research-wiki/scripts/core.mjs'
import { checkedDownload, importLinks, syncKnowledge, uploadFile } from '../ima-research-wiki/scripts/library.mjs'
import { changeKnowledgeTag, changeMediaTag, createKnowledgeFolder, listTags, moveMedia } from '../ima-research-wiki/scripts/governance.mjs'

const scripts = path.resolve('ima-research-wiki/scripts')
const moduleFile = name => path.join(scripts, name + '.mjs')
const command = (root, args) => execFileSync(process.execPath, [moduleFile('wiki'), ...args, '--root', root], {
  encoding: 'utf8', stdio: 'pipe'
})

async function temp(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'IMA 合成验收 '))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('PDF 重复引文以同页图表定位，问答留存后可回查并防重', async t => {
  const root = await temp(t)
  command(root, ['init'])
  const quote = '实验组第七天的平均分和对照组相同。'
  await saveJson(path.join(root, 'inbox', 'study.json'), {
    title: '第七天测验', format: 'pdf', firstPage: 4, access: 'excerpt', doi: '10.0000/synthetic',
    text: '复述待核验读数。\n\n' + quote + '\f表 2 记载样本测验结果。\n\n' + quote
  })
  command(root, ['plan'])
  const [source] = (await readJson(path.join(root, 'plan.json'))).items
  const candidate = { id: source.id, version: source.version, topic: '学习保持', tags: ['测验'],
    review: '合成节选。', claims: [{ kind: 'result', quote, statement: '此处比较第七天。', measure: '平均分' }] }
  const result = path.join(root, 'result.json')
  await saveJson(result, { items: [candidate] })
  assert.throws(() => command(root, ['apply', '--result', result]), /多页/)
  candidate.claims[0].anchor = '表 2'
  await saveJson(result, { items: [candidate] })
  command(root, ['apply', '--result', result])
  const evidence = JSON.parse(command(root, ['ask', '--question', '第七天测验'])).evidence
  assert.equal(evidence.length, 1)
  assert.equal(evidence[0].page, 5)
  assert.equal(evidence[0].anchor, '表 2')
  assert.match(evidence[0].snapshot, /^sources\//)
  const draft = { question: '第七天差异是否明显？', topic: '学习保持',
    claims: [{ text: '只报告组均值，缺少统计检验。', citations: ['made-up-id'] }] }
  await saveJson(result, draft)
  assert.throws(() => command(root, ['remember', '--confirm', '--result', result]), /未知或已失效/)
  draft.claims[0].citations = [evidence[0].id]
  await saveJson(result, draft)
  assert.equal(JSON.parse(command(root, ['remember', '--confirm', '--result', result])).saved, true)
  assert.equal(JSON.parse(command(root, ['remember', '--confirm', '--result', result])).saved, false)
  const exported = command(root, ['export', '--topic', '学习保持', '--frontmatter'])
  assert.match(exported, /^---\nschema_version|revision: "[\da-f]{12}"/m)
  assert.match(exported, /第 5 页.*表 2/)
  assert.match(await readFile(path.join(root, 'index.html'), 'utf8'), /问答 · 第七天差异/)
  command(root, ['run'])
  assert.equal(JSON.parse(command(root, ['review'])).impact.length, 1)
})

test('知识库按路径递归读取，筛除危险地址和移出范围的旧资料', async t => {
  const root = await temp(t)
  let hasItems = true
  const calls = []
  const api = async (route, args) => {
    calls.push({ route, args })
    if (route.endsWith('get_knowledge_list')) return { is_end: true,
      knowledge_list: !args.folder_id ? [{ folder_info: { folder_id: 'F', name: '合成文件夹' } }] :
        hasItems ? [{ media_id: 'M', title: '样例网页' }] : [] }
    return { media_type: 20, url_info: { url: 'https://fixture.cos.ap.test.myqcloud.com/a' } }
  }
  const fetcher = async () => new Response('<main><h1>验收</h1><p>完整正文用于验证网页正文提取。</p><script>bad()</script></main>', {
    headers: { 'content-type': 'text/html' }
  })
  const result = await syncKnowledge(root, api, 'K', '', { fetcher })
  assert.equal(result.files, 1)
  assert.ok(calls.some(item => item.args.folder_id === 'F'))
  const roster = await readJson(path.join(root, 'kb-roster.json'))
  assert.match(await readFile(path.join(root, 'inbox', roster.files[0]), 'utf8'), /完整正文/)
  assert.doesNotMatch(await readFile(path.join(root, 'inbox', roster.files[0]), 'utf8'), /bad\(\)/)
  await assert.rejects(checkedDownload('https://example.org/other', {}, () => assert.fail('外部地址不得请求')))
  await assert.rejects(syncKnowledge(root, api, 'other', ''), /另一个知识库/)
  hasItems = false
  await syncKnowledge(root, api, 'K', '', { fetcher })
  const resultPlan = JSON.parse(command(root, ['plan']))
  assert.equal(resultPlan.pending, 0)
  const health = JSON.parse(command(root, ['health']))
  assert.ok(health.groups.structure.some(entry => entry.text.includes('合成文件夹')))
})

test('文件上传保留原始字节、显式目标和失败停止门', async t => {
  const root = await temp(t)
  const file = path.join(root, '合成验收.txt')
  const bytes = Buffer.from('原始 UTF-8 内容和原尾行。\r\n')
  await writeFile(file, bytes)
  const seen = []
  const api = async (endpoint, args) => {
    seen.push({ endpoint, args })
    if (endpoint.endsWith('check_repeated_names')) return { results: [{ name: '合成验收.txt', is_repeated: false }] }
    if (endpoint.endsWith('create_media')) return { media_id: 'M', cos_credential: { cos_key: 'object' } }
    return { media_id: 'M' }
  }
  await assert.rejects(uploadFile(api, 'K', 'F', file, async () => { throw Error('TIMEOUT') }), /TIMEOUT/)
  assert.ok(!seen.some(item => item.endpoint.endsWith('add_knowledge')))
  await uploadFile(api, 'K', 'F', file, async (_key, sent) => assert.deepEqual(sent, bytes))
  const last = seen.at(-1).args
  assert.equal(last.folder_id, 'F')
  assert.equal(last.title, '合成验收.txt')
  const urls = await importLinks(async () => ({ results: {} }), 'K', 'F', ['https://example.org/ref'])
  assert.deepEqual(urls, [{ url: 'https://example.org/ref', code: null, success: false }])
})

test('文件夹创建和移动以目录回读为准，识别空成功响应', async () => {
  let made = false
  let moved = false
  const api = async (endpoint, args) => {
    if (endpoint.endsWith('get_knowledge_list')) {
      const entries = args.folder_id === 'dst' ? (moved ? [{ media_id: 'M', title: '资料' }] : []) :
        [{ media_id: 'M', title: '资料' }, ...(made ? [{ folder_id: 'dst', name: '已归档' }] : [])]
      return { is_end: true, knowledge_list: entries.filter(entry => !moved || args.folder_id === 'dst' || !entry.media_id) }
    }
    if (endpoint.endsWith('create_folder')) { made = true; return {} }
    assert.deepEqual(args, { src_knowledge_base_id: 'K', dst_knowledge_base_id: 'K', dst_folder_id: 'dst', infos: [{ media_id: 'M' }] })
    return { move_results: {} }
  }
  assert.deepEqual(await createKnowledgeFolder(api, 'K', '', '已归档'), { folderId: 'dst', reused: false })
  assert.deepEqual(await createKnowledgeFolder(api, 'K', '', '已归档'), { folderId: 'dst', reused: true })
  await assert.rejects(moveMedia(api, 'K', 'M', '', 'dst'), /未确认成功/)
  moved = true
  assert.equal((await moveMedia(api, 'K', 'M', '', 'dst')).skipped, true)
})

test('标签可分页查询和逐项回读，空写入结果不能当作成功', async () => {
  const labels = new Set(['原始'])
  const links = new Set(['原始'])
  let ignore = false
  const api = async (route, args) => {
    assert.equal(args.knowledge_base_id, 'K')
    const rows = [...labels].filter(tag => !args.keyword || tag.includes(args.keyword))
    if (route.endsWith('tag_list')) {
      const offset = Number(args.cursor ?? 0)
      return { items: rows.slice(offset, offset + 1).map(tag_name => ({ tag_name })),
        is_end: offset + 1 >= rows.length, next_cursor: String(offset + 1) }
    }
    if (route.endsWith('get_knowledge_list')) return { is_end: true,
      knowledge_list: args.tags?.some(tag => !links.has(tag)) ? [] : [{ media_id: 'M', title: '合成资料', tags: [...links] }] }
    if (ignore) return {}
    if (route.endsWith('tag_add') || route.endsWith('tag_remove')) {
      assert.equal(args.item_id, 'M')
      assert.equal(args.item_name, '合成资料')
    }
    if (route.endsWith('tag_add')) { labels.add(args.tag_name); links.add(args.tag_name) }
    if (route.endsWith('tag_remove')) links.delete(args.tag_name)
    if (route.endsWith('tag_rename')) {
      labels.delete(args.old_tag_name)
      labels.add(args.new_tag_name)
      if (links.delete(args.old_tag_name)) links.add(args.new_tag_name)
    }
    if (route.endsWith('tag_delete')) { labels.delete(args.tag_name); links.delete(args.tag_name) }
    return {}
  }
  assert.equal((await changeMediaTag(api, 'K', '', 'M', '问答', true)).skipped, false)
  assert.equal((await changeMediaTag(api, 'K', '', 'M', '问答', true)).skipped, true)
  assert.deepEqual(await listTags(api, 'K'), ['原始', '问答'])
  assert.deepEqual(await listTags(api, 'K', '问'), ['问答'])
  await assert.rejects(changeKnowledgeTag(api, 'K', '原始', '问答'), /已存在/)
  await changeKnowledgeTag(api, 'K', '原始', '来源')
  assert.ok(links.has('来源'))
  ignore = true
  await assert.rejects(changeMediaTag(api, 'K', '', 'M', '问答', false), /无法|未能/)
  await assert.rejects(changeKnowledgeTag(api, 'K', '来源'), /无法|未能/)
  ignore = false
  await changeMediaTag(api, 'K', '', 'M', '问答', false)
  await changeKnowledgeTag(api, 'K', '来源')
  assert.deepEqual(await listTags(api, 'K'), ['问答'])
  assert.equal(links.size, 0)
})

test('MCP 使用 stdio，隔离原生问答、授权写入和本地证据', async t => {
  const root = await temp(t)
  const helper = path.join(root, 'fake-helper.mjs')
  await writeFile(helper, "export const imaApi = async (endpoint, args, opts) => { if (opts.baseUrl !== 'https://ima.qq.com') throw Error('unexpected host'); return JSON.stringify({code:0, data:{endpoint, note_id:'test-note',content:'合成资料'}}); };")
  const provider = path.join(root, 'provider.mjs')
  await writeFile(provider, "import {createInterface} from 'node:readline'; for await (const line of createInterface({input:process.stdin})) {const m=JSON.parse(line); if(m.id===1) console.log(JSON.stringify({jsonrpc:'2.0',id:1,result:{protocolVersion:'2025-06-18',capabilities:{}}})); if(m.id===2) console.log(JSON.stringify({jsonrpc:'2.0',id:2,result:{content:[{type:'text',text:JSON.stringify({answer:'合成回答',download_headers:{authorization:'EXAMPLE'}})}]}}));}")
  const config = path.join(root, 'provider.json')
  await saveJson(config, { command: process.execPath, args: [provider] })
  const requests = [
    { method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { method: 'tools/list' },
    { method: 'tools/call', params: { name: 'get_note_content', arguments: { noteId: 'test-note' } } },
    { method: 'tools/call', params: { name: 'create_note', arguments: { folder: 'F', markdown: '# 合成', confirm: false } } },
    { method: 'tools/call', params: { name: 'ask_knowledge_base', arguments: { question: '合成问题', knowledge_base_id: 'K' } } }
  ].map((msg, index) => JSON.stringify({ jsonrpc: '2.0', id: index + 10, ...msg })).join('\n') + '\n'
  const out = execFileSync(process.execPath, [moduleFile('mcp'), '--root', root, '--ima-helper', helper, '--native-mcp', config],
    { input: requests, encoding: 'utf8', timeout: 10000 }).trim().split('\n').map(line => JSON.parse(line))
  assert.equal(out[0].result.protocolVersion, '2025-06-18')
  assert.ok(out[1].result.tools.some(tool => tool.name === 'ask_evidence'))
  assert.match(out[2].result.content[0].text, /合成资料/)
  assert.equal(out[3].result.isError, true)
  assert.match(out[4].result.content[0].text, /configured-native-mcp.*合成回答/)
  assert.doesNotMatch(out[4].result.content[0].text, /authorization|EXAMPLE/)
})

test('定时配置只生成本机模板，默认同步和待审，不发布', async t => {
  const root = await temp(t)
  const output = path.join(root, '计划 & 验收')
  const result = JSON.parse(execFileSync(process.execPath, [moduleFile('schedule'),
    '--root', root, '--output-dir', output, '--time', '15:25'], { encoding: 'utf8' }))
  assert.equal(result.mode, 'plan')
  assert.equal(result.publishes, false)
  const contents = await readFile(result.output, process.platform === 'win32' ? 'utf16le' : 'utf8')
  assert.match(contents, /--plan-only/)
  assert.doesNotMatch(contents, /--confirm|>publish</)
})
