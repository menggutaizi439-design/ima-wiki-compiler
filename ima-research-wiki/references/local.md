# 本地入口

需要 Node.js 22 或更新版本。在技能目录执行。数据目录请单独指定。路径含空格时加双引号。

    node scripts/wiki.mjs init --root ./research-wiki-data
    node scripts/wiki.mjs ingest --root ./research-wiki-data --file paper.md --access excerpt --url https://example.org/paper
    node scripts/wiki.mjs plan --root ./research-wiki-data
    node scripts/wiki.mjs apply --root ./research-wiki-data --result result.json
    node scripts/wiki.mjs lint --root ./research-wiki-data

每批最多三份。正文为 UTF-8。PDF 需要 Poppler 的 pdftotext（可用 --pdf-tool 指定），扫描件先做 OCR，超长文按章拆分。网页使用 Agent 提取后的正文及来源 URL。文件移动后可用原来的 --source-id 更新同一条资料。历史快照保存在 sources。

## 从 ima 知识库收录

    node scripts/wiki.mjs list-kb --root ./research-wiki-data
    node scripts/wiki.mjs browse-kb --root ./research-wiki-data --kb 知识库ID
    node scripts/wiki.mjs sync-kb --root ./research-wiki-data --kb 知识库ID --kb-folder 可选文件夹ID

省略最后一项会从所选库的根目录同步。知识库和文件夹范围确定后会绑定本地目录。支持读取有权访问的 ima 笔记、文本、可导出的 HTML 和 PDF（带文本层）。从 PDF 原文定位页码和短图表编号。原文由外部站点提供，或格式需要专门提取器时，列入待读，不生成结论。24 MiB 下载上限适用于内置下载入口，较大文件可以使用已导出的原文。

其他入口包括 import-url、upload、create-kb、create-folder、move-media，写入时须显式指定目标及 --confirm。移动和建文件夹以目录回读为准。对需要逐项查看目录和文件状态的入口，可读 [MCP 工具说明](mcp.md)。

## 证据问答与体检

    node scripts/wiki.mjs ask --root ./research-wiki-data --question "研究怎样度量结果？"
    node scripts/wiki.mjs remember --root ./research-wiki-data --result draft.json --confirm
    node scripts/wiki.mjs health --root ./research-wiki-data --max-age-days 180

ask 返回出处、原句与证据编号。审阅后的 draft.json 使用 {"question":"问题","topic":"已有主题","claims":[{"text":"经核对的论点","citations":["复制证据编号"]}]}。保存后在同主题 Wiki 浏览及导出。引用定位会验证，论点的成立还要核对样本、方法、识别假设和条件。health 返回结构、矛盾候选、孤立和过期复核提示。export 可加 --frontmatter，导出导览元数据及内容修订号。

## 跨主题联动

    node scripts/wiki.mjs impact --root ./research-wiki-data --title "资料标题"
    node scripts/wiki.mjs link --root ./research-wiki-data --title "资料标题" --related "主题一" --related "主题二"

impact 列出使用相同度量或标签的候选主题。资料标题重名时传工作区里的 --source-id。确认相关性后可把一份资料关联到多个已有主题，重复关联不会重复显示。导览仍复用同一个原文快照，发布时按各自目标核对新增内容。

## 自动化

指定来源笔记本 ID，发布的目标笔记本请与来源分开。

    node scripts/wiki.mjs sync --root ./research-wiki-data --folder 来源笔记本ID
    node scripts/wiki.mjs run --root ./research-wiki-data --folder 来源笔记本ID --with-codex

第二条命令同步笔记，调用已登录的 Codex CLI，验证结果并更新本地 Wiki。启动前确认 Codex 可处理该批正文。没有变更时跳过模型。仅处理本地资料时去掉 --folder。已安装官方 ima-skill 时可加 --ima-helper 与 ima_api.cjs 路径，否则读取支持的环境变量或本机凭证文件。

也可加 --kb 知识库ID 和可选 --kb-folder 文件夹ID 来同步指定目录。run 完成会生成 review-queue.json，或用 review 读取。队列保留各来源的联动候选，避免无新增的一轮冲掉待审项目。

    node scripts/schedule.mjs --root ./research-wiki-data --output-dir ./scheduler --time 09:00 --folder 来源笔记本ID

该命令为当前 Mac 生成 launchd plist，为当前 Windows 生成任务计划程序 XML。默认同步并生成待审批次，选择 --with-codex 才会在定时任务里使用已登录的 Codex 自动编译。生成时从 PATH 查找并记录绝对路径，也可用 --codex-bin、--pdf-tool 明确指定。Windows 请选择 .exe。先手动验证，再在任务计划程序导入 XML，或将 plist 放入用户的 LaunchAgents 后用 launchctl bootstrap。模板生成本身不注册计划。任务只同步和整理，本地 Wiki 的待审条目在确认位置后通过 publish 写入 ima。

## 发布

    node scripts/wiki.mjs export --root ./research-wiki-data --topic "主题名"
    node scripts/wiki.mjs publish --root ./research-wiki-data --topic "主题名" --folder 目标笔记本ID --confirm
    node scripts/wiki.mjs publish --root ./research-wiki-data --topic "主题名" --note 已有笔记ID --confirm

两条 publish 命令择一。定时 run 只更新本地 Wiki。发布失败或超时时，请按发布编号核对 ima 中的实际状态，避免再次误写。备份 state.json 后再按结果处理待确认状态。若进程异常退出留下锁文件，先核对文件记录的进程已经退出。
