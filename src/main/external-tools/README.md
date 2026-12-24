# 外部工具（入站 MCP）

让这台电脑上支持 MCP 的程序查找素材库并提出修改建议。用户行为见[交互规格](../../../docs/design/INTERACTIONS.md#workspace-外部工具)，取舍见 [ADR 0496](../../../docs/adr/0496-local-programs-use-the-library-through-scoped-mcp-keys.md)。这不是插件运行时，不加载第三方代码。

| 文件 | 责任 |
| --- | --- |
| `external-tools.ts` | 开关、端口、授权与建议的唯一入口；开关操作排队，不会留下两个服务 |
| `mcp-server.ts` | Streamable HTTP，无会话，只回普通 JSON |
| `grants.ts` | 具名密钥与权限；只存 SHA-256 摘要，最多 20 个 |
| `tools.ts` | 对外的全部工具面、参数校验和错误措辞 |
| `proposals.ts` | 待确认建议的保存、核对与采用 |

- 服务只监听 `127.0.0.1`，端口从 47720 起选定后不再变。拒绝带 `Origin` 或 `Host` 不符的请求，网页无法借浏览器调用。请求体上限 256 KiB，同时处理 8 个。
- 工具按权限出现：`search` 有 `search_assets`、`get_asset`、`library_overview`；`preview` 有 `get_preview`（最长边 1024 的 JPEG）；`propose` 有 `propose_changes`、`get_proposal`。没有权限的工具不列出，调用时与不存在的工具回答相同。
- 查找与读取经过 [library-tools](../library-tools/README.md)，不返回文件名、路径、原件或设置。
- 建议绑定资料库、素材与提出时的内容。用户采用时才经 `ActiveLibraryHost` 的正式写入保存，素材已变化或目标文件夹已不在时失败，且不留下部分改动。内容本就相同的建议算作已完成。回收站中的素材不列出也不计数。移除工具会撤回它未处理的建议，移除时仍在途中的请求也不能再提交。待确认上限 200 条。
- 管理命令只对桌面端开放，网页端只显示说明。

验证：`npm run test-external-tools`。
