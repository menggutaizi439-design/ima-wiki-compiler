import { readFile, realpath } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { askEvidence, rememberAnswer } from './answers.mjs'
import { atomic, lint, listSources, loadState, withLock } from './core.mjs'
import { officialApi } from './ima.mjs'
import { addNoteToKnowledge, browseKnowledge, checkNames, importLinks, noteApi, readBases, readMedia,
  saveMedia, searchKnowledge, syncKnowledge, uploadFile } from './library.mjs'
import { callNative } from './native-mcp.mjs'
import { changeKnowledgeTag, changeMediaTag, createKnowledgeBase, createKnowledgeFolder,
  inspectHealth, listTags, moveMedia } from './governance.mjs'
import { render, topicFrontmatter } from './view.mjs'

const { values } = parseArgs({ options: {
  root: { type: 'string' }, 'ima-helper': { type: 'string' }, 'native-mcp': { type: 'string' },
  'file-root': { type: 'string' }, 'pdf-tool': { type: 'string' }
} })
const root = path.resolve(values.root ?? 'research-wiki-data')
const approvedFiles = path.resolve(values['file-root'] ?? root)
const string = { type: 'string' }
const bool = { type: 'boolean' }
const strs = { type: 'array', items: string }
const tools = new Map()

const register = (name, description, props, required, action, writes = false) => {
  tools.set(name, { definition: { name, description, inputSchema: {
    type: 'object', properties: props, required, additionalProperties: false
  }, annotations: { readOnlyHint: !writes } }, action })
}
const api = () => officialApi(values['ima-helper'])
const writeAllowed = args => {
  if (args.confirm !== true) throw Error('须明确确认本次操作和范围。')
}
const fileInside = async (value, forWrite = false) => {
  const home = await realpath(approvedFiles)
  const candidate = path.resolve(home, value)
  const actual = forWrite ? path.join(await realpath(path.dirname(candidate)), path.basename(candidate)) : await realpath(candidate)
  const rel = path.relative(home, actual)
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel))
    throw Error('文件超出配置的 --file-root。')
  return actual
}

register('list_knowledge_bases_full', '列出 ima 知识库。配置了原生提供方时保留该提供方支持的标识。', {}, [], async () =>
  values['native-mcp'] ? callNative(values['native-mcp'], 'list_knowledge_bases_full', {}) :
    { mode: 'official-openapi', knowledgeBases: await readBases(await api()) })
register('get_addable_knowledge_base_list', '获取可添加内容的 ima 知识库。', {}, [], async () => readBases(await api(), true))
register('browse_knowledge_base', '列出知识库指定文件夹的媒体和子文件夹。', { kb: string, folder: string, recursive: bool }, ['kb'],
  async args => browseKnowledge(await api(), args.kb, args.folder, args.recursive))
register('search_knowledge', '通过 ima OpenAPI 在指定知识库搜索。', { kb: string, query: string }, ['kb', 'query'],
  async args => searchKnowledge(await api(), args.kb, args.query))
register('get_note_content', '读取指定 ima 笔记正文。', { noteId: string }, ['noteId'],
  async args => (await api())(noteApi + 'get_doc_content', { note_id: args.noteId, target_content_format: 0 }))
register('get_media_info', '读取指定 ima 媒体或正文。默认只列媒体类型和可用性。', { mediaId: string, includeText: bool }, ['mediaId'],
  async args => readMedia(await api(), args.mediaId, { detailsOnly: !args.includeText, pdfTool: values['pdf-tool'] }))
register('download_media', '保存获授权的媒体原文件到 --file-root，保留原始字节。', { mediaId: string, destination: string, confirm: bool },
  ['mediaId', 'destination', 'confirm'], async args => {
    writeAllowed(args)
    return saveMedia(await api(), args.mediaId, await fileInside(args.destination, true))
  }, true)
register('import_urls', '导入网页或微信文章到指定 ima 知识库。', { kb: string, folder: string, urls: strs, confirm: bool },
  ['kb', 'urls', 'confirm'], async args => {
    writeAllowed(args)
    return importLinks(await api(), args.kb, args.folder, args.urls)
  }, true)
register('create_note', '在指定 ima 笔记本新建一篇 Markdown 笔记。', { folder: string, markdown: string, confirm: bool },
  ['folder', 'markdown', 'confirm'], async args => {
    writeAllowed(args)
    return (await api())(noteApi + 'import_doc', { folder_id: args.folder, content_format: 1, content: args.markdown })
  }, true)
register('add_note_to_knowledge_base', '把已有笔记收录到指定 ima 知识库。', { kb: string, folder: string, noteId: string, title: string, confirm: bool },
  ['kb', 'noteId', 'title', 'confirm'], async args => {
    writeAllowed(args)
    return addNoteToKnowledge(await api(), args.kb, args.folder, args.noteId, args.title)
  }, true)
register('check_repeated_names', '检查目标知识库的同名文件。', {
  kb: string, folder: string, names: { type: 'array', items: {
    type: 'object', properties: { name: string, media_type: { type: 'integer' } },
    required: ['name', 'media_type'], additionalProperties: false
  } }
}, ['kb', 'names'], async args => {
  if (!args.names.length || args.names.length > 2000) throw Error('每批需包含 1–2000 个文件名。')
  return checkNames(await api(), args.kb, args.folder, args.names)
})
register('upload_file', '校验文件原始字节、查重、上传，再加入指定 ima 知识库。', { kb: string, folder: string, file: string, confirm: bool },
  ['kb', 'file', 'confirm'], async args => {
    writeAllowed(args)
    return uploadFile(await api(), args.kb, args.folder, await fileInside(args.file))
  }, true)
register('ask_knowledge_base', '通过用户明确配置的 MCP 提供方调用 ima 原生知识库问答。', { question: string, knowledge_base_id: string },
  ['question', 'knowledge_base_id'], args => {
    if (!values['native-mcp']) throw Error('缺少原生问答提供方。可配置 --native-mcp 或用 ask_evidence 检索本地证据。')
    return callNative(values['native-mcp'], 'ask_knowledge_base', args)
  })
register('ask_evidence', '检索整理过的证据，返回原文、页段位置和留存时使用的证据编号。', {
  question: string, topic: string, limit: { type: 'integer' }
}, ['question'], async args => askEvidence(await loadState(root), args.question, args))
register('remember_answer', '将确认后的带引用问答放入指定 Wiki 主题。', { file: string, confirm: bool }, ['file', 'confirm'],
  async args => {
    writeAllowed(args)
    const draft = JSON.parse(await readFile(await fileInside(args.file), 'utf8'))
    return withLock(root, async () => {
      const state = await loadState(root)
      const outcome = await rememberAnswer(root, state, draft)
      const findings = await lint(root, state, await listSources(root))
      await atomic(path.join(root, 'index.html'), render(state, findings))
      return outcome
    })
  }, true)
register('sync_knowledge_base', '把指定知识库目录可读取的资料收录进本地待整理区。', { kb: string, folder: string, confirm: bool },
  ['kb', 'confirm'], async args => {
    writeAllowed(args)
    const connection = await api()
    return withLock(root, () => syncKnowledge(root, connection, args.kb, args.folder, { pdfTool: values['pdf-tool'] }))
  }, true)
register('export_guide', '读取指定主题的版本化 Markdown 导览。', { topic: string }, ['topic'],
  async args => ({ markdown: topicFrontmatter(await loadState(root), args.topic) }))
register('audit_wiki', '检查 Wiki 的结构、证据差异、孤立主题和待复核资料。', { maxAgeDays: { type: 'integer' } }, [],
  async args => inspectHealth(root, await loadState(root), args.maxAgeDays))
register('create_knowledge_base', '创建经确认的 ima 知识库，默认私人知识库。', { name: string, shared: bool, confirm: bool },
  ['name', 'confirm'], async args => {
    writeAllowed(args)
    return createKnowledgeBase(await api(), args.name, args.shared)
  }, true)
register('create_knowledge_folder', '在指定范围建立可回读验证的新文件夹。', { kb: string, folder: string, name: string, confirm: bool },
  ['kb', 'name', 'confirm'], async args => {
    writeAllowed(args)
    return createKnowledgeFolder(await api(), args.kb, args.folder, args.name)
  }, true)
register('move_knowledge_media', '在指定知识库或跨库移动所选文件，回读来源和目标后报告。',
  { kb: string, mediaId: string, sourceFolder: string, destinationKb: string, destinationFolder: string, confirm: bool },
  ['kb', 'mediaId', 'confirm'], async args => {
    writeAllowed(args)
    return moveMedia(await api(), args.kb, args.mediaId, args.sourceFolder, args.destinationFolder, args.destinationKb)
  }, true)
register('list_knowledge_tags', '列出指定知识库的标签，可按关键词过滤。', { kb: string, keyword: string }, ['kb'],
  async args => listTags(await api(), args.kb, args.keyword))
register('change_media_tag', '为指定目录中的文件添加或移除标签，回读确认变更。',
  { kb: string, folder: string, mediaId: string, tag: string, add: bool, confirm: bool },
  ['kb', 'mediaId', 'tag', 'add', 'confirm'], async args => {
    writeAllowed(args)
    return changeMediaTag(await api(), args.kb, args.folder, args.mediaId, args.tag, args.add)
  }, true)
register('rename_knowledge_tag', '对指定知识库的标签逐库改名。该操作影响此标签在本库的所有关联。',
  { kb: string, tag: string, replacement: string, confirm: bool },
  ['kb', 'tag', 'replacement', 'confirm'], async args => {
    writeAllowed(args)
    return changeKnowledgeTag(await api(), args.kb, args.tag, args.replacement)
  }, true)
register('delete_knowledge_tag', '在指定知识库删除一个标签及它的全部关联。',
  { kb: string, tag: string, confirm: bool }, ['kb', 'tag', 'confirm'], async args => {
    writeAllowed(args)
    return changeKnowledgeTag(await api(), args.kb, args.tag)
  }, true)

function validate(value, schema) {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const fields = schema.properties
    return (schema.required ?? []).every(key => Object.hasOwn(value, key)) &&
      Object.entries(value).every(([key, item]) => Object.hasOwn(fields, key) && validate(item, fields[key]))
  }
  if (schema.type === 'array') return Array.isArray(value) && value.every(item => validate(item, schema.items))
  if (schema.type === 'integer') return Number.isSafeInteger(value)
  if (schema.type === 'string') return typeof value === 'string' && value.isWellFormed() && Boolean(value.trim()) && value.length <= 100000
  return typeof value === schema.type
}

const versions = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'])
const respond = (id, payload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n')
const failure = (id, code, message) => respond(id, { error: { code, message } })
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let request
  try { request = JSON.parse(line) } catch { failure(null, -32700, 'Parse error'); continue }
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    failure(null, -32600, 'Invalid request')
    continue
  }
  if (!Object.hasOwn(request, 'id')) continue
  const { id, method, params } = request
  if (method === 'initialize') {
    const requested = params?.protocolVersion
    respond(id, { result: { protocolVersion: versions.has(requested) ? requested : '2025-06-18',
      capabilities: { tools: {} }, serverInfo: { name: 'ima-wiki-compiler', version: '0.2.0' } } })
  } else if (method === 'ping') {
    respond(id, { result: {} })
  } else if (method === 'tools/list') {
    respond(id, { result: { tools: [...tools.values()].map(tool => tool.definition) } })
  } else if (method === 'tools/call') {
    const tool = tools.get(params?.name)
    const args = params?.arguments ?? {}
    if (!tool || !validate(args, tool.definition.inputSchema)) {
      failure(id, -32602, 'Invalid tool or arguments')
      continue
    }
    try {
      const value = await tool.action(args)
      respond(id, { result: { content: [{ type: 'text', text: JSON.stringify(value) }] } })
    } catch (error) {
      respond(id, { result: { isError: true,
        content: [{ type: 'text', text: error instanceof SyntaxError ? '响应或输入 JSON 格式错误。' : error.message }] } })
    }
  } else {
    failure(id, -32601, 'Method not found')
  }
}
