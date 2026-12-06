# 科研资料归纳规则

- 一个主题围绕一个具体问题。优先复用输入 topics 里的主题名。按研究问题、构念、指标、方法、样本和时期理解资料。用稳定标签连接相关主题。
- 每个论点陈述一项可定位的内容。前人结果、作者本研究报告的结果、作者推测与自己的推断要分开。区分关联、机制证据与因果识别。
- 每个论点附复制自原文的连续证据片段 quote，至少 12 字符、至多 650 字符，位于单一段落。核对样本、方向、数值、单位和限定条件。仅有相似关键词时不写结论。
- kind 取 research-question、sample、measurement、method、result、limitation、hypothesis。measurement 记录变量名、计算方式与分母或单位，sample 记录样本对象与时期。原文缺字段时写待核验。statement 不超过 350 字符。
- access 为 note、abstract 或 excerpt 时，用 review 解释当前资料覆盖范围和缺失证据。只有标题时使用空 claims 并说明原因。即使是 full-text，也应记录缺失的表、公式或补充材料。
- 结论方向不同，先对照度量、样本、时期、识别策略及效应量。在 review 标明需复核的问题及出处。
- 引句明确支持可比较的结果时，填写稳定的度量名 measure 和方向 direction，方向取 increase、decrease 或 no-clear-change。其他情形留空。结果不显著不可写为没有效应。
- anchor 只填原文确实出现的短图表编号（如“表 2”），没有编号时必须传空字符串。page 只在 PDF 中填实际页码，从 firstPage 起按正文里的换页符计数，无法确认时传 0。没有 PDF 页码的笔记和网页一律传 0。不要填“正文”“原文”一类占位图表编号。
- 原样返回每份资料 id 和 version。每条资料只出现一次，最多 8 个标签、12 个论点。review 无补充可留空，资料范围受限或证据不足时须填写。只输出结构规定的 JSON 字段。

参考 Andrej Karpathy 的 [LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) 的原料、Wiki 和治理关系。Gao 等（2023）在 [ALCE 论文](https://aclanthology.org/2023.emnlp-main.398/) 第 3.3 节区分论点的引用覆盖度和引用相关性。脚本可核对引句和位置，是否足以支持结论仍需检验。

分批整理是工程选择。Liu 等（2024）通过改变相关信息在长输入中的位置，观察到模型表现会随信息位置变化。逐批核对身份、引句和上下文，再汇入 Wiki。每批三份是起步设置，可用实测结果调整。[Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/)
