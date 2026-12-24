# 本机助手

画布操作见[本机助手交互](../../../docs/design/INTERACTIONS.md#本机助手)。本模块只在用户明确发起时处理本次图片和问题。普通收录、查找、标签与 OCR 仍走各自的工作流。默认在主窗口内以面板打开，桌面可移到独立窗口。

- [对话](conversation.ts)在支持工具的模型上用[资料库只读工具](../library-tools/README.md)查找素材，每次查找都作为步骤显示。素材在本次会话内编号为 A1、A2……，模型看不到内部标识。历史回合连同当时的查找结果一起送回，追问不必重查。回答提到没有查到过的编号时，先撤回重答一次；仍出现则在末尾注明这些编号不是查到的素材。回答到达长度上限时保留已写出的部分并注明。停止会同时结束进行中的查找。
- 模型在本机运行，或通过[主机推理](../inference-host/README.md)运行在用户自己的主机上。主机模型闲置后会退出，所以面板在开始写问题时发出 `prepare`：助手模型读入固定提示词，查找模型同时启动，请求不含问题和素材。已在运行或已有请求的模型不再唤醒，因为主机连接同时只接受四个请求；助手已在运行时也不提前启动查找模型，以免内存小的主机为它腾出位置而退出助手。唤醒失败不提示，由随后的提问说明原因。

- [会话](assistant-session.ts)把桌面主窗口或当前网页作为所有者。资料库身份、代际、会话令牌和租约必须相符。附图后对画布的其他操作不改变附件。另一次附加只追加仍有效的新图。请求、发送时顺序、工具结果只驻留本次会话。未发送的问题随面板与独立窗口的切换一起移动。
- [附件](assistant-attachments.ts)通过 Host 按 ID 读取当前版本和受管预览，在本地生成小缩略图。送入推理前再次核验预览摘要。附图只以有序的画面送入，不附带文件路径、原件、标题、OCR 或私人笔记；素材的文字信息只能经查库工具取得。
- [执行](assistant-execution.ts)通过共享资源账本准备图片、申请一次多图请求和模型驻留。取消后撤销输出，只有确认物理退出才释放驻留预算。未确认退出保留占用。模型身份、响应顺序和工具范围分别校验。不能解析的响应不产生可操作建议。
- [窗口](assistant-window.ts)只提供读取、操作和更新通知。主窗口负责启动及检查器导航。网页仅接收所属会话的定向更新。断连撤回会话，切库与退出时在释放资料库前排空。预览失效即移除相关回答，不把同名替换当成原图。

## 推演审阅与保存

模型文本不授权写库。用户点击「送到检查器核对」后，[会话](assistant-session.ts)仅在 Host 内存登记一次审阅票据，绑定发送时冻结的图序、所涉图片预览与原件摘要、实时 `sessionToken`、租约、客户端所有者、字段与模型工具能力。[检查器组件](../../renderer/components/assistant/CreativeNotes.tsx)与 [Hook](../../renderer/components/assistant/useCreativeNote.ts)在静图侧栏分别呈现独立的「推演提示词」（`prompt`）与「修改建议」（`idea`），不修改画面分析、笔记或检索索引。

- **当前、原建议与草稿**：送审自动选中对应图片并展开定位字段；核对区并列显示当前已保存内容、推演来源、助手原建议与草稿编辑框。取消不写库；已有未保存草稿时新建议不会覆盖编辑，须显式「沿用本端草稿核对新建议」。
- **显式升级与并发冲突**：库结构低于 v21 时禁止自动升级，须显式勾选备份并升级至 v21 才可保存（[持久化](../../main/library-lifecycle/creative-notes.ts)与 [schema](../../main/library-lifecycle/creative-notes.schema.ts)）。并发修改触发冲突时保留本端输入并展示库中当前值与编辑基准，须点「核对后采用当前版本为基准」后才能再次确认；已保存项可独立「修订」并由同库另一端回读。
- **断连、未知回执与草稿恢复**：保存前先落盘本机草稿与 `requestId`，断连或未确认回执时锁定草稿并通过「核对推演保存结果」按回执幂等核验；未查到回执时可「确认未保存后继续编辑」或「放弃本次推演」。草稿按库作用域暂存/挂起，绝不保存票据、会话令牌或对话原文；断连、撤权、重开或恢复后的审阅草稿不重获写权限，须重新送审。切库、关库或资产修订变化立即撤销未保存审阅并隔离草稿。

普通构建的缺组件路径见[双端验收](../../../.codex/skills/verify-dam/features/assistant.md)。[受控双端测试](../../../scripts/assistant-electron.e2e.test.mjs)在临时构建中替换运行器。该替身只能在测试配置加载，没有发行资格。[平台对照条件](../../../docs/checkpoints/issue-37-20261213/assistant-protocol.md)另列实际读图、工具和退出资格。

## 本机部署

Mac 助手允许 Splash 能加载并通过实际读图测试的不同发布方、不同量化档位。以下使用独立的[登记命令](../../../scripts/deploy-splash.ts)。登记写入本机选定 DAM 配置目录下的 `splash-vision-v1.json`，新进程生效。另有独立的可重建准备记录。不会改云端连接、默认分析模型、索引空间或素材库。

```sh
npm run deploy-splash -- --profile "$PROFILE" --repository "$OWNER_REPO" --quant "$VARIANT" --model "$WEIGHTS" --projector "$MMPROJ" --draft "$DRAFT"
```

- 指定已有的配置目录、发布方与仓库名（如 `SC117/Qwen4-35B-A3B-abliterated-UD-GGUF`）、档位和本机绝对路径。模型可给 GGUF 首片或模型目录。投影和草稿模型参数仅在该组合需要时提供。命令不访问模型站点。仓库名和档位由使用者声明，内容摘要用于区分实际文件，不认证发布者。
- [文件核验](splash-installation.ts)逐个读取分片、视觉组件、草稿及目录文件计算 SHA-256，拒绝符号链接与缺件。记录系统、处理器、引擎身份及各文件的设备、节点、大小和时间。每次执行前后复核这些属性。换件或系统身份变化时重新登记。登记失败不会替换上一份记录。移走当前配置下的登记文件并重启即可停用；恢复相同组合可重新验证登记。请保留原始文件。
- [运行器](splash-runtime.ts)仅使用本机 `~/Models/DAM/engines/Splash.app` 中已核对构建的 Apple Silicon 版本，执行前检查完整签名封印与固定代码摘要。未验证的构建不能直接替换。每次显式提问独立启停，使用私有临时目录和 Unix 套接字，离线启动，单并发，8192 上下文。Metal 预算 10 GiB，统一内存预留 12 GiB。设备不满足预算时不切换模型。
- [模型准备记录](splash-preparation.ts)仅复用 Splash 为本地模型生成的文件清单、路径与摘要，保存在同一配置下的 `splash-preparation-v1.json`，仅当前用户可读写。登记或首次加载时生成。每次提问仍校验登记、原始文件属性和引擎，启动新进程并重建临时目录。文件变更会阻止原登记继续使用。只有准备记录丢失、损坏或与当前登记不匹配时才回到完整准备，准备记录本身不能授予运行资格。退出 DAM 后可单独删除这份缓存，下一次准备会变慢。问题、图片、回答、推理缓存与运行密钥不写进准备记录。
- 用两组不同编号的合成海报核对单图、双图正反序、流式文字和四项工具参数。每组均须读对编号与角落。双图不通过只允许单图；工具缺少文字或调用不符时停用工具。服务声明、流协议和退出也必须可核对。工具只产生有限的图号引用和草稿建议，不授予模型文件、云端或写库权限。合成样本不签发跨设备资格。

双图登记完成后，运行 `node scripts/run-ts-test.mjs scripts/verify-splash-session.ts "$PROFILE"` 可复验。仅使用合成红蓝图片和已登记的本机运行器。第一次在流式回答中停止，第二次核对图片顺序，均检查驻留预算归零。该命令不改登记或连接。

## 核对已有组件

[设置](../../renderer/components/assistant/AssistantSettings.tsx)仅发起本机文件核对。用户选择固定档位，再在 Host 上选实际文件夹。[检查器](assistant-files.ts)只打开清单内的文件，分块读出完整摘要，核对文件身份、大小与变化时间。当前窗口离开、所属客户端失效、切库或退出会取消。核对结果只对本次文件有效，不授予执行资格。没有登记可运行的组合时 [运行器入口](assistant-models.ts)保持关闭。

- [固定清单](qwen4-artifacts.json)按仓库修订区分同名分片。Mac 使用 [Unsloth 3260a77](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/3260a77d6f04ad2a5b227b1915b6a1d148140fad)，另需 [RadixArk DFlash2](https://huggingface.co/RadixArk/Qwen4-35B-A3B-Dflash2/tree/162f0a55c9d0649a91eaf7d4514df15f6c5c95c8)。Windows 按 [Strata 的固定清单](https://github.com/Niko1221/Strata/blob/d0974216df54da94e980d64c046f3c1e2699414b/terminal/strata_control/qwen4_family.py#L923)核对 [Unsloth 85a5118](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/85a51187d937d87d799be9a10fa30732ee31432c)。仅其中六档在该标准清单。历史对照与独立部署分别记录发布方。
- 目录下保留量化名子目录及两份 GGUF 原名。第一片是主权重，第二片是 PLE。根目录为 mmproj-BF16.gguf。Mac 另保留 DFlash2 子目录中的 config.json 与 model.safetensors。体积按摘要与长度去重。引擎归档、展开、预处理、额外加速模型、缓存和运行峰值另计。Strata 这里只核对三件模型原始文件，未确认其 MTP 准备、转换和启动。
- 官方 [Splash 1.7.6](https://github.com/incoai/splash/tree/847c53d85470b526ad7cd7e7893ea25e27c69c4c) 需要 M3 或更新芯片及 macOS 26.4+。24 GiB 只作本次对照下限。[Strata 0.2.29](https://github.com/Niko1221/Strata/releases/tag/v0.2.29) 的本次 Windows 初筛范围限 x64 与具有当前独立显存读数、计算能力和驱动记录的 NVIDIA 卡。尚未核实其他后端。

## 离线对照

运行 `npm run inspect-assistant -- --device` 查看本机初筛和各档摘要标识。用 `--verify UD-IQ3_XXS 已有目录` 核对该组合，另报告根目录内的参考发布归档，不解包。退出成功只表示所选模型文件匹配。用 `--controlled` 检查[合成字码与判分](../../../scripts/assistant-trials.ts)，不执行模型。

仅在合格 Mac、用户明确指定已有模型和官方归档时，用 `--splash 已有目录` 执行[合成海报对照](../../../scripts/test-support/assistant-mac-trial.ts)。需备齐两档低量化及官方 arm64 macOS 26 命令行归档，并有临时副本余量。只复制已列文件到隔离目录，核对失败不执行。固定离线参数、单并发、8192 上下文、零温度、种子 3711、上限 320，连接本次自有 Unix 套接字。分开记录首字、总时长、参数判分、Metal、引擎读盘、启动进程物理占用、系统交换、取消与进程组退出。启动进程读数不能说明引擎子进程总峰值。输出只用于[逐项审查](../../../docs/checkpoints/issue-37-20261213/assistant-protocol.md)，任何评分都不登记产品运行器。
