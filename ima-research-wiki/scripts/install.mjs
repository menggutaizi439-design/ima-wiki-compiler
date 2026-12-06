import { cp, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const skill = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const root = path.resolve(process.argv[2] || path.join(process.env.CODEX_HOME || path.join(homedir(), '.codex'), 'skills'))
const destination = path.join(root, 'ima-research-wiki')
await mkdir(root, { recursive: true })
const existing = await lstat(destination).catch(error => {
  if (error.code !== 'ENOENT') throw error
  return null
})
if (existing) throw Error('目标已有同名技能。请先备份，避免覆盖安装。')
const temporary = await mkdtemp(path.join(root, '.ima-research-wiki-'))
try {
  for (const name of ['SKILL.md', 'agents', 'scripts', 'references'])
    await cp(path.join(skill, name), path.join(temporary, name), { recursive: true, errorOnExist: true })
  await rename(temporary, destination)
  console.log(destination)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
