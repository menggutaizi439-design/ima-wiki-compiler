# MCP 接入

在 Codex 或其他支持 MCP stdio 的 Agent 注册本项目入口。需要 Node.js 22 或更新版本。替换示例中的绝对路径。

    {
      "mcpServers": {
        "ima-wiki-compiler": {
          "command": "node",
          "args": [
            "/path/ima-research-wiki/scripts/mcp.mjs",
            "--root", "/path/wiki-data",
            "--file-root", "/path/approved-files"
          ]
        }
      }
    }

Codex 也可以用以下命令注册。已有全局 ima-skill 时附上 --ima-helper 和已安装的 ima_api.cjs 路径。没有全局技能时，连接器读取本机 IMA OpenAPI 环境变量或凭证文件。

    codex mcp add ima-wiki-compiler -- node /path/ima-research-wiki/scripts/mcp.mjs --root /path/wiki-data

## 工具与数据范围

- IMA OpenAPI：列可读、可添加的知识库，按库检索、浏览、读笔记或媒体、下载原文件、导入网页、创建笔记、把笔记加入知识库、查重及上传文件。可建立知识库和文件夹，移动文件时按目录回读核实。
- 标签治理：list_knowledge_tags 可查询标签，change_media_tag 为指定文件添加或移除关联，rename_knowledge_tag 和 delete_knowledge_tag 处理指定库的标签。后两项影响库内该标签的全部关联。各项写入要求明确目标及确认。
- 本地证据：ask_evidence 返回变量、样本、方法、结论等证据，包含页段、图表编号、来源快照和引用编号。remember_answer 保存审阅后的草稿，export_guide 导出，audit_wiki 提供体检。
- sync_knowledge_base 将明确指定的范围同步到本地待整理区。外部网站正文、扫描件和不支持解析的原文件需补充可读原文；有权下载的文件可以单独拉取。文件工具只使用 --file-root 下的路径。

## ima 原生问答

ask_knowledge_base 和 list_knowledge_bases_full 可连接用户明确信任且已在本机配置的原生 MCP 提供方。通过 --native-mcp 指定一个本地配置文件，只需包含已有进程的 command、args 和必要的 env。本项目不会自动搜索浏览器会话或安装提供方。

没有配置提供方时，ask_knowledge_base 会提示缺少接入，ask_evidence 仍可查询本地已编译证据。未配置提供方的列表工具使用官方 OpenAPI。已用模拟提供方测试转发与凭证字段过滤。真实的 ima 原生问答和引用自动下载依赖上游提供方，需用指定知识库单独验收。

[MCP stdio 标准](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) · [腾讯 ima 授权入口](https://ima.qq.com/agent-interface)
