import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { askEvidence, rememberAnswer } from '../ima-research-wiki/scripts/answers.mjs'
import { atomic, commit, lint, listSources, loadState, makePlan, saveJson } from '../ima-research-wiki/scripts/core.mjs'
import { render } from '../ima-research-wiki/scripts/view.mjs'

const root = path.resolve(process.argv[2] || 'demo-output')
const archive = path.join(root, 'inbox')
await mkdir(archive, { recursive: true })
const examples = [
  { title: '样例 A · 研发补贴与专利申请', access: 'excerpt', topic: '研发补贴与企业创新',
    tags: ['政策评估', '创新质量'], kind: 'result',
    text: '样例 A 使用虚构的企业面板。政策实施后，样本企业的发明专利申请增加，专利被引变化不显著。',
    claim: '样例报告的是专利申请数量，尚缺被引增加的证据。',
    review: '合成样例。实际阅读时应检查系数、区间和各项指标的定义。' },
  { title: '样例 B · 研发费用与专利质量', access: 'abstract', topic: '研发补贴与企业创新',
    tags: ['政策评估', '创新质量'], kind: 'measurement',
    text: '样例 B 使用虚构的上市公司数据。研究以授权后五年内收到的引用次数衡量专利质量，统计窗口为五年。',
    claim: '样例使用五年引用次数度量质量，与样例 A 的申请数量不同。',
    review: '仅摘要样例。要拿来比较效应方向，还要回原文查看样本选择与识别策略。' },
  { title: '样例 C · 政策评估中的对照组', access: 'note', topic: '政策评估与识别',
    tags: ['政策评估', '研究设计'], kind: 'limitation',
    text: '样例 C 记录一个假想案例：相邻地区在政策前趋势不同，直接将相邻地区作为对照组有局限。',
    claim: '做对照组比较前，应检查政策实施前的趋势。',
    review: '这是教学笔记，暂时没有已验证的外部原文。' }
]
for (const example of examples) {
  await saveJson(path.join(archive, example.title.slice(0, 4) + '.json'), example)
}
const state = await loadState(root)
const current = await listSources(root)
const plan = makePlan(state, current.sources, current.skipped, 3)
const items = plan.items.map(item => {
  const example = examples.find(value => value.title === item.title)
  return { id: item.id, version: item.version, topic: example.topic, tags: example.tags,
    claims: [{ kind: example.kind, quote: example.text, statement: example.claim }], review: example.review }
})
if (items.length) await commit(root, state, plan, { items })
const topic = '研发补贴与企业创新'
const question = '两个样例如何衡量企业创新？'
const { evidence } = askEvidence(state, '专利申请 五年引用', { topic })
const citations = evidence.filter(item => item.kind === 'result' || item.kind === 'measurement').map(item => item.id)
await rememberAnswer(root, state, { topic, question, claims: [{
  text: '样例 A 报告发明专利申请数量，样例 B 用授权后五年内的引用次数衡量专利质量。两者各有度量范围。', citations
}] })
await atomic(path.join(root, 'index.html'), render(state, await lint(root, state, current)))
await writeFile(path.join(root, '示例说明.txt'), '本页面使用合成示例，所有文献与研究结果均为虚构。\n')
console.log(path.join(root, 'index.html'))
