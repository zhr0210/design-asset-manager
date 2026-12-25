# Main services

设置、AI 连接配置和自有推理进程的服务。素材、标签和搜索由当前资料库的 [Host](../../../docs/subsystems/library-lifecycle.md#library) 负责，不在这里。

- `settings.service.ts`、`settings/`：应用设置的保存、兼容和迁移。
- `ai-backends/`：AI 连接配置、连通检查和模型列表。
- `ai-runtime/`：llama.cpp 运行包和 Python 依赖核对，见[说明](ai-runtime/README.md)。

旧的 Worker 轮询、OCR、颜色和运行时安装服务已按 [ADR 0501](../../../docs/adr/0501-remove-retired-runtime-code.md) 删除。
