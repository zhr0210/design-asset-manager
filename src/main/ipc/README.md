# Main IPC

每个 `*.ipc.ts` 注册一组命名命令，核对发送方和参数后交给对应的 Host 或控制器。桌面 IPC 与本机浏览器的 HTTP 入口共用同一处理函数。

- `main-ipc-composition.ts`：唯一的正式注册入口。文件存在不代表已注册。
- `active-library.ipc.ts`：当前资料库的命令。`assets:delete` 固定拒绝，删除走回收流程。
- `settings.ipc.ts`、`ai-backend.ipc.ts`、`ai-connection.ipc.ts`：设置与 AI 连接。
- `basic-analysis.ipc.ts`、`background-*.ipc.ts`、`asset-ocr.ipc.ts`、`tag-*.ipc.ts`：分析、文字和标签。
- `visual-ai.ipc.ts`、`image-tools.ipc.ts`、`work-media.ipc.ts`、`asset-export.ipc.ts`：深度分析、图片工具、视频和导出。
- `external-tools.ipc.ts`、`model-library-workspace.ipc.ts`、`legacy-readonly-workspace.ipc.ts`：外部工具、模型管理和旧库只读访问。

## 规则

- 改通道名时同步 Client、浏览器命令表和测试。
- 校验放在处理函数旁边。页面只传素材编号和有限选项，不传文件路径。
- 描述写入先比较原值再提交，提交后由资料库事件刷新页面。
- 图片工具的 `source` 缺省为预览图；读取原件只在 Main 内进行。裁剪区域以转正、旋转和镜像后的画面为准，保存只接受核对回执。
- 旧的 Runtime、Worker、下载和路径迁移通道已按 [ADR 0501](../../../docs/adr/0501-remove-retired-runtime-code.md) 删除。浏览器端调用会得到 `CAPABILITY_UNAVAILABLE`，桌面端没有处理函数，调用直接失败。

完整链路见 [Local Host](../../../docs/subsystems/local-host.md#clients)。
