import { pathToFileURL } from 'node:url'

let input = ''
for await (const chunk of process.stdin) input += chunk
try {
  const { moduleFile, endpoint, body } = JSON.parse(input)
  const dependency = await import(pathToFileURL(moduleFile).href).then(module => module.default ?? module)
  if (typeof dependency.imaApi !== 'function') throw Error('missing imaApi')
  const response = JSON.parse(await dependency.imaApi(endpoint, body, { baseUrl: 'https://ima.qq.com' }))
  process.stdout.write('\n' + JSON.stringify({ response }) + '\n')
} catch (error) {
  const reason = error.updateContext ? '官方 ima-skill 提示有更新，请先核对版本。' :
    error.message === 'fetch failed' ? '无法连接官方 ima API。' : '官方 ima-skill 调用未完成。'
  process.stdout.write('\n' + JSON.stringify({ error: reason }) + '\n')
}
