# 推理主机连接

让 DAM 使用你自己的另一台电脑做标签、描述、画面文字、画面含义和助手。主机一侧的部署见 [host-inference](../../../host-inference/README.md)，取舍见 [ADR 0497](../../../docs/adr/0497-heavy-models-run-on-a-host-the-user-owns.md)。

| 文件 | 责任 |
| --- | --- |
| `inference-host.ts` | 核对、确认、断开、状态和每个角色的唯一调用入口 |
| `host-address.ts` | 地址规则：明文 HTTP 只接受字面私有地址，其他必须 HTTPS |
| `host-vision.ts` | 标签与描述请求；标签用固定字段和受限词表 |
| `host-ocr.ts` | 画面文字请求，去掉小模型的重复行 |
| `auto-index.ts` | 主机在线时补齐画面含义索引；用户暂停的任务保持暂停 |

- 连接分两步：`review` 只读主机状态并说明会发送什么，`confirm` 才保存。密钥经既有凭据服务存入系统钥匙串，不进设置、日志或错误信息。
- 确认的是每个角色的模型名和文件指纹。主机换了模型时调用被拒绝，状态变为「需要重新确认」。
- 发送的是预览图和文字，不发送原件；补读局部文字时只发送框选的那一块。
- 离线、密钥被拒、内存不足和繁忙分别反馈；主机恢复后自动继续。

验证：`npm run test-inference-host`、`npm run test-host-gateway`。
