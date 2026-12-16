# #37 本机模型部署与云端通路 · 2026-12-16

本次只处理 AI 后端。环境为 Apple M2 Max、64 GiB、macOS 27.2.1。全部问题、图片和资料库测试使用合成样本。没有启动或验证前端，没有替换已安装的 DAM 应用，没有更改云端连接、后台计划、默认分析模型或活动检索空间。

## 本机助手

已按[本机部署步骤](../../../src/main/assistant/README.md#本机部署)在 DAM-Mac 配置目录写入独立的 `splash-vision-v1.json`。新版 Main 在新进程读取。当前机器实测的是 SC117/Qwen4-35B-A3B-abliterated-UD-GGUF 的 UD-Q4_K_XL，第二片含 IQ4_NL。独立登记可接受其他发布方，仍须逐个核验实际文件和读图能力。Windows 未测。

| 本机已有文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| 权重第一片 | 24719106144 | `a61b69570bf33ed81ba1b6c43e634df5c3c89bcb9ac954b3b2c5f81b2060eb7d` |
| 第二片 | 11520258240 | `419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4` |
| mmproj-BF16.gguf | 902822144 | `db3ccef727493272bd338ca87a3e186caaf5fe442118de1c561f7e07ac15a70e` |

本机 Splash 1.8.0-m1 的原安装中有八份额外 Python 缓存。保留原安装，在 `~/Models/DAM/engines/Splash.app` 副本移除这八份缓存后通过严格封印核对。完整代码摘要为 `d534b242883f44b1b96f7082a2e9d96c12e51c8a1ffdcce760f190a96eae31e7`。该构建为 ad hoc 签名，无 Team ID，未证明发布者身份。登记组合指纹为 `5fc5aab18010ab99484291b0ca0cd3697c5f561f5ec880ff8fd10b3348b3ede3`。

首次探索遇到 Markdown 和角落数组。明确 JSON 形状后，两次工具调用参数符合预期但回答为空，只在隔离目录取得无工具结果。要求先回答再调用后，原[判分](../../../scripts/assistant-trials.ts)在两组海报的十次提问上全部通过，含单图、双图正反序、流式回答及 read、compare、locate、draft 四项工具参数。引擎报告 Metal 峰值 9,265,201,152 字节。此结果只证明图号、顺序和建议内容，不授权自动写库或操作外部程序。工具提示经上述样本调整，仍缺独立盲测。

[后端会话复验](../../../scripts/verify-splash-session.ts)从真实登记读取运行器，使用合成 Host。先在流式回答时停止，再次冷启动核对红蓝顺序和两次预算归零。首次复验从提交到出现文字为 41.0、45.3 秒，第二次共 56.9 秒。最终驱动复验分别为 45.6、39.7 秒，停止到终止状态用时 775 毫秒，重开到完成共 43.9 秒。旧版本可能无法读取带新来源的推演记录，已用同一临时库核对两类记录的备份和恢复。

## 下载与独立测量

新增模型均取自魔搭 ModelScope，按文件修订、大小和 SHA-256 核对后保存在 `~/Models/DAM`。其中 RadixArk/Qwen4-35B-A3B-Dflash2 两件，OpenBMB/MiniCPM-V-4.7-1B-gguf 三件，google/embeddinggemma-2 十三件。模型清单见 [DFlash2](../../../src/main/assistant/qwen4-artifacts.json)、[MiniCPM](../../../scripts/test-support/analysis-gguf.ts)和[图文编码器](../../../scripts/test-support/retrieval-packages.ts)。

MiniCPM 的视觉投影在原 b11429 上未被识别。仅[测量命令](../../../src/main/services/ai-runtime/README.md#minicpm-本机测量)指定来自 ggml-org/llama.cpp 的 b13360 Mac arm64 引擎归档，SHA-256 为 `489781cbc058763ee5f2b1ff5803c97df63a2d2f513cd7be48cd2366910901ba`。两线程 CPU 首次请求约 300 秒后失败，仍在 [DAM-P022](../../agents/DEVELOPMENT-PROBLEMS.md#dam-p022) 跟踪。首次短 Metal 探查曾报取消，后续短测和两轮完整测量成功，未确定那次取消原因。

每档在相同 11 张图上按三种次序测量标签、描述、文字，另做一轮风格。只限制文字结构时，Q4 每轮通过 29/33 个字段，F16 为 28/33。分别增加标签、描述和风格结构约束后得到下表。每档三轮计数一致，数值为单轮结果。

| Metal 档位 | 加载 | 进程峰值字节 | 标签 / 描述 / 文字通过数 | 风格通过数 | 标签严格匹配 | 字符错误 |
| --- | ---: | ---: | --- | ---: | --- | --- |
| Q4_K_M | 3.03 秒 | 1703430688 | 11 / 11 / 10 | 11 | 预测 77，命中 3，目标 22 | 29/111 |
| F16 | 3.93 秒 | 1703726584 | 11 / 11 / 10 | 11 | 预测 88，命中 0，目标 22 | 29/111 |

两档均区分了六月与七月海报。Q4 有一次文字不完整，F16 有一次文字未通过校验。两档在两张空白对照上均误报文字。进程指标不能代表整机统一内存峰值。字段仅进入临时测量回执，未授予自动分析资格。

- 现有 RapidOCR 运行时完成合成图检测，返回三个框和有限数值。仅测检出，未测识别准确率。
- [双编码器测量](../../../scripts/measure-retrieval-encoders.ts)使用现有 SigLIP2 及独立的 EmbeddingGemma 2 环境。原空闲内存检查曾取消，改用 Host 同款采样后，两者在中文、英文、混合、图片各命中 2/2，重启各复用 14 个向量。没有独立留出集或盲审，未据此迁移用户索引。

## 云端通路及回归

只在临时环境验证。[Pi 集成](../../../scripts/pi-visual.integration.test.ts)通过七项，真实 Pi 运行时向本机回环服务发送合成预览。[提供者与 Host 集成](../../../scripts/visual-ai-provider.integration.test.ts)通过十一项，覆盖授权、取消、截断重试、费用确认、迟到回复及保护人工字段。另有 OpenAI 兼容适配器本机测试。未发起任何真实云端推理，没有验证云端账号、余额或供应商可用性。

本轮 16 组后端命令全部退出成功，含助手、分析、检索、运行包、创作来源及上述推理通路。另对 Main、共享契约和相关后端脚本执行 TypeScript 检查。未做全应用构建或界面验收。
