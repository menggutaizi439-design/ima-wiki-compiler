import { constants } from 'node:fs'
import { access, mkdir, stat } from 'node:fs/promises'
import { userInfo } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { atomic, hash } from './core.mjs'

const { values } = parseArgs({ options: {
  root: { type: 'string' }, folder: { type: 'string' }, kb: { type: 'string' },
  'kb-folder': { type: 'string' }, 'ima-helper': { type: 'string' }, 'codex-bin': { type: 'string' },
  'pdf-tool': { type: 'string' }, time: { type: 'string', default: '09:00' },
  'with-codex': { type: 'boolean' }, 'output-dir': { type: 'string' }
} })
if (!values.root || !values['output-dir']) throw Error('请指定专用 --root 和 --output-dir。')
if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(values.time)) throw Error('定时时间格式为 HH:MM（本地时间）。')
if (values['kb-folder'] && !values.kb) throw Error('指定 --kb-folder 时须同时指定 --kb。')

const root = path.resolve(values.root)
const target = path.resolve(values['output-dir'])
const windows = process.platform === 'win32'
async function schedulerBinary(explicit, name) {
  const executable = explicit ? path.resolve(explicit) : null
  const candidates = executable ? [executable] : (process.env.PATH ?? '').split(path.delimiter)
    .filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, name + (windows ? '.exe' : '')))
  for (const file of candidates) {
    if (windows && path.extname(file).toLowerCase() !== '.exe') continue
    if (!(await stat(file).catch(() => null))?.isFile()) continue
    if (await access(file, constants.X_OK).then(() => true, () => false)) return file
  }
  if (explicit || name === 'codex') throw Error('请用 --' + (name === 'codex' ? 'codex-bin' : 'pdf-tool') + ' 指定可执行文件的绝对路径。')
  return undefined
}

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'wiki.mjs')
const args = [cli, 'run', '--root', root, values['with-codex'] ? '--with-codex' : '--plan-only']
for (const key of ['folder', 'kb', 'kb-folder']) {
  if (values[key]) args.push('--' + key, values[key])
}
if (values['ima-helper']) args.push('--ima-helper', path.resolve(values['ima-helper']))
if (values['with-codex']) args.push('--codex-bin', await schedulerBinary(values['codex-bin'], 'codex'))
const pdf = await schedulerBinary(values['pdf-tool'], 'pdftotext')
if (pdf) args.push('--pdf-tool', pdf)
const [hours, minutes] = values.time.split(':').map(Number)
const name = 'ima-wiki-' + hash(root).slice(0, 10)
const label = 'org.imawiki.' + name
const xml = value => String(value).replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch])

const plist = '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
  '<plist version="1.0"><dict><key>Label</key><string>' + label + '</string><key>ProgramArguments</key><array>' +
  [process.execPath, ...args].map(arg => '<string>' + xml(arg) + '</string>').join('') + '</array>' +
  '<key>WorkingDirectory</key><string>' + xml(root) + '</string><key>StartCalendarInterval</key><dict>' +
  '<key>Hour</key><integer>' + hours + '</integer><key>Minute</key><integer>' + minutes + '</integer></dict>' +
  '<key>StandardOutPath</key><string>' + xml(path.join(root, 'scheduler.out.log')) + '</string>' +
  '<key>StandardErrorPath</key><string>' + xml(path.join(root, 'scheduler.err.log')) + '</string></dict></plist>\n'
const quoteWin = value => '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"'
const user = (process.env.USERDOMAIN ? process.env.USERDOMAIN + '\\' : '') + userInfo().username
const task = '<?xml version="1.0" encoding="UTF-16"?>\n' +
  '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">' +
  '<Triggers><CalendarTrigger><StartBoundary>2000-01-01T' + values.time + ':00</StartBoundary>' +
  '<Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger></Triggers>' +
  '<Principals><Principal id="Owner"><UserId>' + xml(user) + '</UserId><LogonType>InteractiveToken</LogonType>' +
  '<RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>' +
  '<StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT1H</ExecutionTimeLimit></Settings>' +
  '<Actions Context="Owner"><Exec><Command>' + xml(process.execPath) + '</Command><Arguments>' +
  xml(args.map(quoteWin).join(' ')) + '</Arguments><WorkingDirectory>' + xml(root) +
  '</WorkingDirectory></Exec></Actions></Task>\n'

await mkdir(target, { recursive: true, mode: 0o700 })
await mkdir(root, { recursive: true, mode: 0o700 })
const output = path.join(target, windows ? name + '.xml' : label + '.plist')
await atomic(output, windows ? Buffer.from('\ufeff' + task, 'utf16le') : plist)
console.log(JSON.stringify({ output, platform: process.platform, daily: values.time,
  observes: { notes: values.folder ?? null, knowledgeBase: values.kb ?? null },
  mode: values['with-codex'] ? 'compile' : 'plan', publishes: false }))
