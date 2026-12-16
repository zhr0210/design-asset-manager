# 自有推理Runtime与保留诊断

跨层职责与用户入口见[所属子系统](../../../../docs/subsystems/ai-system.md#execution)，三类执行目标及模型选择/排程/驻留/准入的分界见[职责表](../../../../docs/subsystems/ai-system.md#scheduling-ownership)。本模块只拥有自有Runtime的真实实例/allocator及回收，不因此取得用户启动服务的终止权。本文只解释局部当前机制；历史资格不在此累积，具体参数以当前源码/聚焦检查为准。

## 入口与拥有者

managed-vision-runtime管理可信Python/原生GGUF执行，managed-gguf-packages校验平台运行包；OCR、retrieval、Pi使用独立拥有者，共享资源准入而非共享任意allocator。

## MiniCPM 本机测量

[分析测量](../../../../scripts/test-support/analysis-gguf.ts)允许在 Apple Silicon 上显式使用已核对的 b13360 归档。原有 b11429 正式运行包与下载选项保持不变。b13360 用于识别 MiniCPM-V 4.7 的视觉投影。只有指定 `--metal` 或 `--metal-optimized` 且本机统一内存设备和压力可读时才申请 Metal，模型与投影共用内存预算。单字段测试按标签、短描述、画面文字、风格分别限制 JSON 结构，再按原有条件验收。引擎、权重、计算方式和输出约束都进入测量身份。部分辨认不会清空已有文字。

```sh
npm run measure-analysis-fields -- --q4 "$WEIGHTS" "$ENGINE/llama-b13360-bin-macos-arm64.tar.gz" --metal
```

`WEIGHTS` 为 MiniCPM 的绝对目录，`ENGINE` 为归档所在的绝对目录。以 `--f16` 替换 `--q4` 可对照另一档。用 `--metal-optimized` 替换 `--metal` 可单独测量[新版读图方案](../../background-analysis/README.md#minicpm-分项识别)。两档权重共用同一套规则。保留 `--metal` 用于原方案对照。只有本次临时目录持有测量回执。结果不改变资料库绑定、外部连接或后台计划。

## 状态、提交与失败

模型/解释器/依赖/runner指纹冻结到实例；准备保护由消费者finally解除，驻留要等实际close。每次launch物理退出与异步文件清理分开，旧清理不能确认新进程。UNKNOWN保持隔离/占用；资源可用不恢复已撤销业务权限。

## 平台与保留接口

Mac Metal共享RAM只算一池，libproc观测绑定创建身份；Windows CPU/CUDA及原生约束按实际配置。32个旧Runtime IPC仍禁用，platform-ai-branch-evidence的record/readStatus仅是保留Seam，不启动模型或授予资格。

## 详细契约、来源与验证

[逐段技术契约](../../../../docs/subsystems/ai-system.md#execution)保留命名接口/版本下的全部适用机制与保护。[迁移前完整技术/演进原文](../../../../docs/history/documentation-rebuild-20261015/modules/src--main--services--ai-runtime--README.md)保存全部细节、数字和当时上下文；其旧“当前/未验/禁用/下一步”只对应原日期，不能替代本页与实际源码。修改局部参数时精确查该来源及对应源码/测试，保留仍适用保护，不从摘要推导放宽。

实际命令见package.json、.codeindex/tests-map.json和子系统验证入口。用户功能按[真实验收](../../../../docs/agents/ui-ux-acceptance.md)执行；UI/真实推理/原生/库资格分列，当前版本只见CURRENT-STATE，不把内部接线或本次重写当新PASS。
