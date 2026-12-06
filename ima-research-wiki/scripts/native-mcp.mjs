import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readJson } from './core.mjs'

const sanitize = (value, depth = 0) => {
  if (depth > 25) return null
  if (Array.isArray(value)) return value.map(item => sanitize(item, depth + 1))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/authorization|cookie|token|secret|api.?key|credential|download_(url|headers)/i.test(key))
      .map(([key, item]) => [key, sanitize(item, depth + 1)]))
  }
  return value
}

export async function callNative(configFile, tool, args) {
  if (!['ask_knowledge_base', 'list_knowledge_bases_full'].includes(tool))
    throw Error('该工具不能通过原生问答提供方调用。')
  const config = await readJson(configFile)
  if (!config || typeof config.command !== 'string' || !config.command ||
      !Array.isArray(config.args) || config.args.some(arg => typeof arg !== 'string'))
    throw Error('原生问答提供方配置须含 command 和 args。')
  // This opt-in process gets the environment explicitly configured by its owner.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|HOME|USERPROFILE|SYSTEMROOT|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG)$/i.test(key)))
  for (const [key, value] of Object.entries(config.env ?? {})) {
    if (typeof value !== 'string') throw Error('提供方环境变量须为字符串。')
    env[key] = value
  }
  const child = spawn(config.command, config.args, { env, windowsHide: true, shell: false,
    stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  try {
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('原生问答服务超时。')), 90000)
      const finish = (fn, value) => { clearTimeout(timer); fn(value) }
      child.on('error', () => finish(reject, Error('无法启动原生问答提供方。')))
      child.stdin.on('error', () => finish(reject, Error('无法连接原生问答提供方。')))
      child.on('exit', () => finish(reject, Error('原生问答提供方提前退出。')))
      const send = data => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
      lines.on('line', text => {
        if (text.length > 2 * 1024 * 1024) return finish(reject, Error('原生问答返回结果超出读取上限。'))
        let msg
        try { msg = JSON.parse(text) } catch { return }
        if (msg.id !== 1 && msg.id !== 2) return
        if (msg.error || msg.result?.isError) return finish(reject, Error('原生问答提供方拒绝请求，请检查配置。'))
        if (msg.id === 1) {
          send({ method: 'notifications/initialized' })
          send({ id: 2, method: 'tools/call', params: { name: tool, arguments: args } })
        } else {
          finish(resolve, msg.result)
        }
      })
      send({ id: 1, method: 'initialize', params: {
        protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ima-wiki', version: '0.2.0' }
      } })
    })
    const payload = result?.structuredContent ?? result?.content?.map(item => {
      if (item.type !== 'text') return null
      try { return JSON.parse(item.text) } catch {
        return String(item.text).replace(/(?:^|\n)[^\n]*(?:authorization|cookie|secret|api.?key)\s*[:=][^\n]*/gi, '')
      }
    }).filter(item => item !== null) ?? []
    return { mode: 'configured-native-mcp', result: sanitize(payload) }
  } finally {
    lines.close()
    child.stdin.end()
    child.kill()
  }
}
