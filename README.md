# IMA-Wiki编译器 · 0.2.0

把指定知识库里的论文、网页和笔记整理成带出处的主题导览。读到新资料时更新已有 Wiki，查过的问题可以作为带引用的条目留存。

## 科研工作流

| 用途 | 支持的操作 |
| --- | --- |
| 从原文整理证据 | 单列变量与度量、样本、方法、结果和局限。保留来源版本、原句、段落、可验证的 PDF 物理页及表号。已有主题可复用同一份原文。 |
| 查证与留存问答 | 检索证据，审阅结论和引用后保存到主题。再次提交相同问答时复用记录，主题页面和 Markdown 导出随之更新。 |
| 定时整理 | Mac 使用 launchd，Windows 使用任务计划程序。按指定范围同步新增和修订，生成待审清单。可开启 Codex 编译本地 Wiki，云端写回由用户核对后确认。 |
| 管理和体检 | 列出、检索和浏览知识库，读笔记、下载原文件、导入链接、上传或查重。支持文件夹创建、文件移动及标签治理。体检提示来源变更、证据冲突、孤立主题和到期复核项。 |

## Codex、通用 Agent 与 MCP

需要 Node.js 22 或更新版本。按顺序执行以下命令，然后打开 `demo-output/index.html` 查看合成示例。

    npm test
    npm run demo
    node ima-research-wiki/scripts/install.mjs

安装程序默认使用 Codex 的 skills 目录，也可指定项目技能目录。其他支持 Agent Skills 的客户端可加载 `ima-research-wiki` 目录。按客户端要求配置 stdio 即可使用 MCP，见 [MCP 接入](ima-research-wiki/references/mcp.md) 和 [本地入口与自动化](ima-research-wiki/references/local.md)。原生 ima 问答、双标识列表和引用自动下载走用户配置的原生 MCP 提供方，本地已编译证据可独立查询。PDF 提取使用 Poppler 的 `pdftotext`。

## 腾讯 ima Copilot

在「我的 copilot → Skills 管理 → 添加 Skill」导入 `research-wiki-ima-copilot` ZIP 或 Markdown。两种包的显示名都是 IMA-Wiki编译器。ima 注册标识使用 `research-wiki`。查看 [ima 工作流](ima-research-wiki/references/ima-native.md)。此包由 Copilot 使用已开放的笔记、知识库和问答工具执行。跨平台本机调度使用上面的 Node.js 入口。

## 验收范围

实际 Mac 上用官方 ima API 验证了合成笔记的 MCP 读取，用 Codex CLI 验证了首次更新和重复运行跳过。已从两页合成 PDF 核对表号与实际页码，也用 launchd 触发过一次待审任务。上传、文件和标签治理、原生 MCP 转发有合成接口测试。已配置 macOS 与 Windows CI，Windows 真机和原生问答提供方仍需验收。引用校验确认原句及位置，论文解释仍需回到原文核对。

对照项目见 [ima-mcp-server](https://github.com/qqpp13465/ima-mcp-server) 和 [IMA Wiki](https://skillhub.360.com/skills/ima-wiki)。
