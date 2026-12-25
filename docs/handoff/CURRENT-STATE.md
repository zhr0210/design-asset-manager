# DAM 当前可用状态

## 2026-12-23 · 完整工作台与主机推理

分支 `t3/complete-workbench` 在 [ADR 0496](../adr/0496-local-programs-use-the-library-through-scoped-mcp-keys.md)、[0497](../adr/0497-heavy-models-run-on-a-host-the-user-owns.md) 下完成新工作台、助手查库、外部工具密钥、导出和主机推理。范围见 [TASK](../../TASK.md)。

- **真实模型**：虚拟机内的开发构建经 [主机推理](../../src/main/inference-host/README.md) 使用 MiniCPM-V 4.7 1B（标签、描述、基础 OCR）、EmbeddingGemma 2（查找）和 SC117 发布的 Qwen4 UD-Q4_K_XL（助手）。18 张样本已走通收录、分析、标签确认/拒绝/修正、重启后读回、按修正后的标签查到，以及桌面和本机浏览器的助手查库问答。主机上的 Qwen4 不是 Unsloth 发布的文件。
- **复审后复测**（2026-12-24）：用真实主机核对了断开重连、停止提问、草稿在面板与独立窗口之间移动，以及新图自动补上标签、描述和文字。
- **外部工具**：脚本客户端以限定范围的密钥查找、读取并提交标签建议，建议经人工核对后才写入。
- **查找门槛**只用 18 张样本校准，没有更大或真人标注的对照。2026-12-24 加入素材自身文字的向量后，用 129 条查询[重新对照](../../src/main/retrieval-workspace/README.md#主机编码与匹配判断)，并在开发构建中用真实主机核对：「竹子水墨画」「bamboo」「retro travel」都找到了对应素材，此前找不到。「城市夜景」仍会误报一张播放器界面。
- **安装包**（2026-12-24，分支 `t3/packaged-app-fixes`）：从 DMG 复制出的 macOS arm64 应用通过安装冒烟、`verify-dam` 常规四项和十个专项。修复前的同日候选另用真实主机走通连接、整理、查找、助手、导出、视频收录、外部工具和浏览器入口。应用只有临时封印，没有开发者签名和公证。同日换上了[自己的图标](../platform/BUILD-AND-RELEASE.md)，尚无正式发布所需的图标批准。更新后首次读取密钥需系统授权一次。
- **本地网络权限**（2026-12-24，分支 `t3/macos-app-identity`）：从访达方式启动时，macOS 会先询问，未允许前连不上主机，界面会说明去哪里打开。此前的安装包与开发版 Electron 共用主程序 UUID，允许会记到 Electron 名下，DAM 仍被拒；改用[自己的 UUID](../platform/BUILD-AND-RELEASE.md)后，允许一次即可连接，换目录重新安装后仍有效。安装版已在界面中连上真实主机，退出重开后保持在线，并完成按画面含义查找和一次助手查库问答。这次用模拟钥匙串启动，未触碰登录钥匙串。
- **退出耗时**：启动后约 15 秒内退出，进程要到启动满 15 秒左右才结束；空白的 Electron 30 应用在同一系统上表现相同。
- **拖出**（2026-12-24，分支 `t3/drag-out`）：在真实窗口中从卡片、多选、检查器图片和导出窗口拖动，交给系统的副本与原件逐字节一致，库内原件不变；少了素材时说明是哪一份。核对时截住了最后一步系统拖放调用，所以松手放进其他软件仍未验证。最初一次运行三个入口都没有交出文件，之后原样重跑未再出现，原因未查明。
- **选择位置**（2026-12-24，分支 `t3/next-polish`）：桌面端改用系统选择窗口，浏览器端保留页面内选择器。自动验收脚本代答系统窗口的请求。开发构建中确认桌面端不再出现页面内选择器，且系统窗口开着时能退出，若还有内容要确认则提示先关闭它；没有截到系统窗口画面，也没有在其中人工选过文件夹。页面内选择器的居中、主按钮和深浅色已在浏览器端核对。同日用 2000 张生成图测得：打开素材库 2.7 秒，查找 0.4 秒内，打开检查器 0.2 秒内；滚动偶有停顿，最长一次 0.95 秒，原因未查；收录全部图片约 4 分 47 秒。
- **外置磁盘**（2026-12-24，分支 `t3/drag-out`）：卷名带空格的磁盘此前一律不能新建或升级素材库，已修复；用带空格和不带空格的 APFS 映像各跑通新建、导出和升级。
- **助手首次回答**（2026-12-24，分支 `t3/assistant-warmup`）：同一问题在开发构建中用真实主机交替各测两遍，助手已休眠、查找模型还在时，从发送到答完由 68 秒和超过 74 秒降到 25 秒和 35 秒。两个模型都休眠时仍约 60 秒，没有改善：同时启动会争用主机的磁盘和内存。主机的查找模型因此改为闲置 1 小时后退出。
- **未验证**：Windows、拖出后放进其他软件、MiniCPM 微调。虚拟机与主机之间的连接未加密，只用于本机虚拟网络。
- 十个旧的标签/后台/Pi 端到端脚本（`tag-*`、`independent-tag-intent`、`background-*`、`ocr-exit`、`pi` 的 `-electron.e2e`）在 `main` 上已因构建替身登记方式改变而不能运行，未接入 CI，本次没有重写；对应路径由[双端验收](../../.codex/skills/verify-dam/features/README.md)和真实模型操作核对。

## 2026-12-23 · #82 画廊标签写入正式 Host

实验画廊可选用正式 Host 保存标签决定，[集成结果与未验项](../../experiments/gallery/REPORT.md#82--标签采纳接入正式数据层2026-12-23)仅覆盖合成图、临时库和标签替身。正式工作台与默认画廊演示不变。真实 MiniCPM 的标签确认、拒绝和修正后来在正式工作台核对过，没有在画廊实验入口单独运行。

## 2026-12-16 · #74 独立画廊实验

[实验报告与限制](../../experiments/gallery/REPORT.md)记录了合成库双端查询、Qwen4 提示词送审和回读，以及受控扩展、Blender 和 MCP 客户端验证。Gemma 在两道空目标题上均误报。正式版未接入实验 Host，未授予第三方插件运行资格。

## 2026-12-16 · #37 本机 AI 与云端通路

[本机部署与实测](../checkpoints/issue-37-20261216/README.md)覆盖 Apple M2 Max 上的 SC117 Qwen4 与 Splash 1.8.0-m1。DAM-Mac 已登记这组文件，新版后端可用两张合成图提问和停止。更换发布方时需要按[登记方法](../../src/main/assistant/README.md#本机部署)重新核验。MiniCPM、RapidOCR、SigLIP2、EmbeddingGemma 2 均已实际运行，未切换默认分析或检索模型。云端连接未改，仅验证本机回环和受控响应。未运行前端或更新已安装的软件。

Qwen4 在同一登记下可复用[模型文件摘要](../../src/main/assistant/README.md#本机部署)，每次提问仍独立启动。MiniCPM 新增[分项识别对照](../../src/main/services/ai-runtime/README.md#minicpm-本机测量)，只用于离线测量。见[优化记录](../checkpoints/issue-37-20261216/README.md#优化复测)。

## 2026-12-15 · 主库功能删减

按 [ADR 0495](../adr/0495-retire-focus-and-work-sets.md)，桌面与网页不再提供专注浏览、工作集和集合窗口。单张图片由检查器进入图片笔记或单素材卡片，视频可在检查器播放。保留旧库和备份兼容，旧工作集和视频参考草稿不自动恢复。悬浮图片集合插件尚未开发，排在插件系统之后。

[删减后验证](../checkpoints/retire-focus-worksets-20261215/README.md)使用 macOS 隔离开发构建 `dam-0573a4b1cb684aee`。桌面与本机网页已验证检查器、图片笔记、比较、视频播放、关库重开和恢复副本。未验证删减后的安装包和 Windows。

## #37 删减前的分支验证（历史，AI 进展见上）

最新[性能复测](../checkpoints/issue-37-20261213/performance.md)使用 `dam-7f614ea88b1a385c`。M2 Max 的万条合成库中，整段输入命中全库的别名，从填写到试点击结束 p95 为自动 155 毫秒、回车 198 毫秒。双端模式切换最慢 39 毫秒。普通复制后首启 p95 为 2.884 秒，快速克隆后为 3.040 秒。首启仍有超标，16 GB 参考机未验。

[本轮终审](../checkpoints/issue-37-20261213/final-review.md)使用未签名的 macOS arm64 安装副本 `dam-0ce8401b9797f367`。已核对失锁重开、专注草稿归属、升级预检、检索计数和两端键盘指引。下文的升级中断、旧版拒开和向量恢复保留各自构建的证据。未验证 Windows 安装、签名升级、16 GB 参考机、真实读屏或目标用户完成率。

在[两套带向量的合成库](../checkpoints/issue-37-20261213/vector-restore.md)上，macOS 安装版能从完整备份恢复单空间和双空间，复用有效持久数据重建索引。新图和回收后恢复的修订仍需明确补差。没有合格运行器时可以继续文字查找，不能切换图文空间。回收后区分当前显示份数和上次查询总数，重新查询后核对最新命中。

macOS 安装版在[升级事务早期中断](../checkpoints/issue-37-20261213/installation.md#migration-interrupt)后阻止直接打开原库。用卷外完整备份独立恢复，重新确认升级，推出原卷后仍可核对另一笔已提交的修改，没有重复写入。另在[单进程失锁](../checkpoints/issue-37-20261213/installation.md#capacity-recovery)时保住了原库和待核对草稿。升级前明确拒绝时可继续编辑。失锁后须重新打开原库并核对回执。

macOS arm64 [独立安装副本](../checkpoints/issue-37-20261213/installation.md)已从合成旧库取回正确的七月原件。旧版拒绝打开 v19–21 三份恢复库，文件均未变。新版能继续编辑。Inkscape 已核对三份原件和可编辑 SVG。v20 修订可查，v21 已确认的推演与来源可独立恢复。专注页只读已保存内容，检查器保留正在编辑的推演草稿。没有验证旧版可写降级、签名升级或 Windows 安装，保留可用的新版本读取程序。

[本机助手](../checkpoints/issue-37-20261213/README.md#local-assistant)已核对桌面独立窗、网页面板、附件与问题隔离和缺组件时阻止发送。排队、分析、停止与撤权的结果来自临时构建内的受控响应。设置可[核对本地组件](../checkpoints/issue-37-20261213/README.md#assistant-platforms)。当时本机低于 Splash 1.7.6 的芯片要求，Windows 待验。当时没有通过图文验证的 Qwen4 组合，不提供云端或其他模型回退。

[唤醒和后台等待](../checkpoints/issue-37-20261213/README.md#device-wake)已通过受控系统事件、真实临时库与 macOS 双端重开核对。后台不在内存恢复观察期或本机推理占用时新领任务。[受控进程对照](../checkpoints/issue-37-20261213/README.md#residency-comparison)含 Inkscape 处理合成 PNG 共存。保持单项重型执行，不推荐双模型共驻。物理睡眠、真实双模型和 Windows 仍待验。

macOS 隔离工作台已分别从桌面和本机浏览器走通同名海报、笔记竞争、工作集定位与返回、误删恢复、闭库备份及独立副本读回。浏览器下载比对原件字节。空配置的提前加载与浏览器图标 404 已在本次分支复现并修复，详见 [DAM-P003](../agents/DEVELOPMENT-PROBLEMS.md#dam-p003)。各次候选与未验平台见[实施检查点](../checkpoints/issue-37-20261213/README.md)。这些工程结果不授予发布或真实模型资格。

[无模型查找与分页](../checkpoints/issue-37-20261213/README.md#search-continuity)已验证桌面和本机浏览器保留文字命中与勾选。运行期失效、断连、翻页和迟到排序由受控测试覆盖。[先出文字对照](../checkpoints/issue-37-20261213/README.md#search-delivery)仅测了隔离 Chromium 与合成延迟，正式工作台仍采用整页返回和既有倒数排名融合。[检索对照条件](../checkpoints/issue-37-20261213/search-protocol.md)尚未取得真实双模型及人工留出对照。[隔离评估](../checkpoints/issue-37-20261213/README.md#retrieval-encoders)的受控进程、文件和缓存检查已通过。当时没有获准的模型包，EmbeddingGemma 2 尚未实测或启用。

[相似推荐与分组](../checkpoints/issue-37-20261213/README.md#similarity)已用真实临时库、受控编码器和工作台合成数据核对归属、只读范围及操作恢复。没有真人盲评，不启用探索重排。

[图文空间切换与回退](../checkpoints/issue-37-20261213/README.md#space-migration)已用两套同维不同指纹的受控 SigLIP2 契约、真实临时库及合成工作台验证。当前环境缺两套实际合格模型，跨编码器质量、真实切换和设备资源峰值仍未验证。

[以图查找](../checkpoints/issue-37-20261213/README.md#example-search)已在隔离 macOS 桌面和网页核对缺模型的提示、原查询和选区。换图、失效、取消与返回后重选用合成界面和受控 Host 验证。未据此认定真实编码器的检索质量，也未批准自动更换向量空间。

旧视觉文字在无专用模型时也可核对、修订和恢复。macOS 桌面与网页已在空配置下核对[同一图片的修订、搜索和重开](../checkpoints/issue-37-20261213/README.md#ocr-recheck)，答复由自建回环服务合成。首次单独保存此类修订须明确同意备份升级到 v20。局部补读只向当前确认者返回建议，已测合成运行器、受管原件取区和手动追加。尚无本轮真实 RapidOCR 的准确率与小字漏行结论。

双端已在 macOS 隔离构建上从同一受管图片生成并独立导出 SVG，可显式另存为独立素材，双端查找、回收恢复、完整退出后重开和异地备份恢复后仍能导出相同字节。Inkscape 对首次和恢复后的产物均实际修改路径、另存并重开。适用范围见[合成样本对照](../checkpoints/issue-37-20261213/vector-results.md)。未测其他设计软件或端到端模型。

## 开发协作与双端回归（2026-12-13）

本机 macOS 已在隔离构建 `dam-b2d7e19df3f14841` 上验证[四条生成样本路径](../../.codex/skills/verify-dam/features/README.md)。工程检查、只读试查、手动刷新与重开库的实际范围见[治理检查点](../checkpoints/agent-governance-20261213/README.md)。未验证真实库、真实推理或其他平台。下方旧候选和已知失败仍按原版本保留。

## main与两工作树整合（2026-10-17）

07c2开发成果（原a7b7803及未提交成果检查点6478b5f）与3bfa原生代码8a4541b已在普通目录整合，生成候选`dam-727af59846e5c7cc`。桌面入口`npm run start:desktop`，macOS B入口`npm run start:work-b`；不会因合并改变默认窗口。构建、相关内部回归与空profile设置导航已验；视觉AI集成测试在原基线/整合候选均超时，未关闭。未运行用户原库迁移、真实模型或物理设备矩阵；下文全部旧候选资格保留原版本范围。

源码共同基线标签`integration/shared-baseline-20261017`；恢复标签、冲突处理、实际检查与续改分工见[整合记录](../checkpoints/main-worktree-sync-20261017/README.md)。原目录保留，07c2使用`codex/design-alignment`，3bfa使用`codex/native-worksets`；实时HEAD须从Git核对，后续各自改动会分歧。

工程文档与任务导航已重整，从[AGENTS](../../AGENTS.md)直接进入相应正文，或按[子系统目录](../subsystems/README.md)定位当前机制/目标/验证。工具迁移证据见[重建检查点](../checkpoints/documentation-rebuild-20261015/README.md)，不改变下述产品候选或资格。

## 本地开发反馈工具（2026-10-15）

07c2的普通`npm run context:route -- --task "具体任务" --json`已返回相关本地问题、分组经验、具体检查与写回位置；`context:check`验证记录。记录更新影响下一次读取，已解决项保留证据但离开待处理集合；经验增长会延后完整记录并显示缺口，不阻断可容纳的源码导航。源码/Node身份和实际运行证据见[本轮结果](../checkpoints/development-feedback-20261015/README.md)。

这是开发工具资格，不更新下面的应用候选或真实模型/UI验收。P001—P003尚未本轮复现，6个未跟踪源码未计trusted覆盖的警告保留。工具变化未推送/发布，不建立定时巡检。

## 07c2当前候选：全窗口设置与任务模块移除（2026-10-14）

候选`dam-d96e08246b8b97c4`，a7b7803加本地未提交差异。主工作区底部只保留设置与明暗外观；设置直接覆盖主窗口，AI与模型、标签、仪表盘、只读旧库、帮助、草稿恢复和退出均在设置内。主页导航、工具及素材搜索不叠加到设置。素材任务中心和采集下载偏好/执行模块已移除；模型下载、本地Copy和原库数据保留。

两端普通空profile实际界面、偏好草稿跨分类、跨端保存与退出重开通过；源码、构建及核心保护检查通过。旧键盘回归缺少当前搜索Client夹具，扩展后台OCR/视觉AI及旧综合Electron回归未完整跑通；空库Store与404控制台诊断仍存在。没有把旧AI模型/用户素材资格转记到新候选。证据及准确启动命令见[本轮结果](../checkpoints/settings-integration-20261014/README.md)。旧预览进程仍需正常退出后重开。

以下条目分别属于先前候选，保留其历史范围。

## 07c2当前候选：菜单与停用集成清理（2026-10-14）

候选`dam-ebab19b0cac16211`，当前工作树基线a7b7803加本地未提交差异。用户可从更多菜单进入标签管理、仪表盘、找回旧素材与帮助；设置资料库页保留本地库管理及只读旧库找回。旧库运行时、七个IPC和预览协议独立，不依赖已停用的外部集成。源码、文本、插件构建资源及旧菜单路径已清理。

启动：本工作树`npm run start:desktop`，继续预览已选公开副本时使用此前profile-v2；当前已运行的旧进程须正常退出后重开。新候选两端空profile正式入口/菜单/设置/旧库取消/退出已验，真实旧库选择和全素材业务矩阵未新验；该次验收仍记录空库加载与 404 提示。证据与启动命令见[本轮结果](../checkpoints/menu-cleanup-20261014/README.md)。以下是各自旧产物的历史资格，不转记到当前候选。

## Issue31 · 07c2工作树设计候选（2026-10-14）

本工作树已实施窄导航、全局入口与单一标题、底部检索/折叠维护、通用角色/明暗/可访问性回退及单素材卡片视觉和主题同步。候选dam-bab1cdcdc23d65f9从正式帮助页核对身份；两端普通会话的可见页面与核心编辑/保存重开有当前证据，三张公共副本的真实SigLIP2向量/中英文排名/以图以及单份公开页OCR151字符成立。准确入口、候选、截图来源与限度见[本轮实施结果](../checkpoints/app-design-alignment-20261014/README.md)。

这些是07c2开发产物的限定资格，不表示普通main目录或旧安装包已替换，也不表示Issue31全部闭环完成。整体仍PARTIAL：物理原生设备/系统偏好、完整异常/跨端恢复及实际下载/旧库矩阵未闭合；工作集悬浮窗及专属预览继续排除，Windows/Linux未验。任务profile不复制既有模型配置或账号，实际本地服务验证复用既有公共profile，并恢复T23选择和退出；原素材未改。不推送、不发布。

## 当前工作树：B 第二轮代码候选（2026-10-15）

用户已明确授权实施本地 S01–S15。工作集内容退役与 v16 备份维护迁移、数量档位/实时调档、26pt背景边缘双击停靠、原生胶囊/滚动名称、窗口标记/置顶/Space，以及系统查看/共享/副本文件管理/剪贴板/ZIP/图像处理/PDF/拼接/OCR/手动和智能遮挡/引用组织均已接入。原件、素材Notebook和独立色板保留，普通默认桌面入口仍独立。

最终候选 `dam-0548c3cde14ab4a3`、原生SHA `556bc597e53237af0cf9d47c3aaf258b6e54862832b7c3b82d9cbadd932f553d` 已经正式B入口启动/正常退出重开。旧PID42714已正常结束。Mac锁屏限制已解除，当前 **PARTIAL_UX_ACCEPTANCE**：真实迁移、数量调档、胶囊/双击、系统菜单与副本产物、RapidOCR、可访问智能遮挡及集合9/0/2/0保存重开已有限定证据。九份公开Original SHA保持，原公开库未迁移。验收发现的前景文字被材质覆盖、分享Escape连带收起/误提示重试、智能文字区域辅助功能缺失已修复并复验；手动画布指针/物理多屏/Spaces/触控板/高帧率及系统Trash放回仍未验。准确版本边界与产物见[原生续测](../checkpoints/b-work-window-second-implementation-20261015/native-acceptance/RESULT.md)。

首个实施检查点编译构建为 `dam-d06367346016b4be`；完整260条命令首轮232返回0/28失败或超时，7类本轮问题修正后定向复验，剩余21类与前轮失败清单同名。准确结果与逐项资格见[本轮检查点](../checkpoints/b-work-window-second-implementation-20261015/README.md)。这不是完整1:1复刻通过：文件信息为 AppKit 信息面板；OCR复用DAM本机RapidOCR，未宣称原版Vision执行器；物理多屏/Spaces/触控板/辅助显示与高帧率另待验。未发布票据、推送或关闭父目标。

## 第二轮准备阶段记录（历史，2026-10-14）

用户已确认退役工作集颜色/文字备注、数量档位尺寸、紧凑背景/边缘双击停靠、原生胶囊与滚动名称、完整本机菜单/交付副本保护及窗口标记。明确暂不实施；现有代码仍98cace0，其备注/颜色和固定展开尺寸仍是实际能力，与新目标有差距。尺寸1/2/3/5/6/7及胶囊、右侧停靠、系统Quick Look/AirDrop选择器已取得限定证据；左右/中部物理输入与完整菜单执行资格单独保留。2026-10-15原版[关键菜单补证](../../artifacts/reverse-engineering/dropover-5.2.0/second-alignment-20261014/menu-key-20261015/RESULT.md)已取得改名/移动/ZIP/转换/缩放/PDF及回收恢复的实际结果，尚不是DAM实现资格。见[已确认准备稿](../product/B-WORK-WINDOW-SECOND-ALIGNMENT-BRIEF-20261014.md)，不以文档更新冒称新构建。

## 当前工作树的B轮廓、锚点与动效修正（2026-10-14）

最终运行/编译候选`dam-c534b500b396a7f9`，原生SHA `275c6cca276a48dc40537d00c7d46469ec87173211f416a09f6d28867c6c6eff`。#33–36代码已实施：系统圆角非激活框架/全尺寸玻璃、中心与左右锚点/保存恢复、批准分段淡化/可取消呈现，以及160ms独立选择背景。

正式公开库→工作模式→原生窗口已复验：紧凑/展开真实key截图无额外直角框/底部方块；中心、左右、主动移位及顶部夹取后收起正确；多选即时菜单范围、备注真实保存/切换保留、最终恢复窗口和原件保全通过。浅色/深色及减少动态效果已实测并恢复系统原设置。9成员、原备注及两色保持，原件SHA一致。

类型、构建、四项原生受控检查及相关真实临时SQLite保护检查通过。完整251项回归230项返回0、21项失败/超时；既有design:check差异保留。正式单屏核心行为可用，整体资格仍PARTIAL：实得连续采样约30fps，物理多屏/Spaces、完整输入法/拖出中断与高帧率原版对照尚未完成。准确范围和证据见[本轮结果](../../artifacts/window-candidates/b-work-window-refinement-20261014/RESULT.md)。锁屏历史阻塞已解除，不借用旧候选资格，不关闭#32–36。

普通默认窗口仍独立；本轮仅当前B工作树的本地实现，没有推送、发布或改动用户原库。

## 前一轮B原生设计实现（2026-10-14）

Issue #26及#27–#30的实现已落地，正式验收PARTIAL。当前工作树使用`npm run start:work-b`，本轮隔离profile与正式入口见[实施检查点](../checkpoints/b-native-design-implementation-20261014/README.md)。普通默认窗口未替换，本轮未推送、发布或改动用户原库。

最终候选`dam-78f30cf9f4bc6f52`，原生SHA256 `07267e86e50446f04a1bef02940918a2d48b53b457ee481d0795f5ae335d6488`。已落实220×240、全底板系统玻璃/系统按钮、真实窗内停靠模糊与可见抓手、菜单明确范围、引用故障反馈，以及浮层/冻结草稿/停靠键盘/展开可见边界保护。正式恢复→停靠Backspace保护→弹出→同窗展开已复验，9成员、备注和颜色保留；同轮先前候选的五类交付已实际生成并按身份记录，不能转记为最终版完整矩阵。

类型、正式构建、3项AppKit与相关临时库检查通过；完整250项轮次229项返回0、21项失败/超时，不表示全仓绿。物理取色、明暗/辅助显示矩阵、最终实际接收与输入/设备连续帧缺口仍保留，详见检查点。以下main核对及旧候选快照保留历史范围，不覆盖本工作树的新实现。

## main合并后的核对

本地main来源B提交63dc760，1462个源码/测试/构建配置文件一致，普通目录旧WIP未混入。合并验证修复了新素材测色消费者遗漏权限基线登记，精确导入范围与拒绝新增Host/Session的反例通过；没有改变产品行为或扩大权限。正式B窗自动保存、正常整Host退出与重开、颜色取消、大预览切图通过，9成员/4色/11原件保持，见[main验证结果](../checkpoints/main-merge-audit-20261013/README.md)。该结果不是全应用无bug声明，以下原生视觉/物理输入/设备及AI/OCR的缺口仍保留。

普通`npm run start:desktop`仍使用原Electron工作窗；当前B原生窗使用`npm run start:work-b`，同一main中保留两种入口，不因合并自动替换默认实现。

## 设计目标与受测产物的区别

设计系统已按Apple参考整理，功能流程与技术机制分别归位；这是文档更新，不是新的应用构建。主要操作采用系统强调色（网页默认蓝色）、紧凑220×240 pt、全底板明显Liquid Glass和顶部常显原生按钮是已批准的设计目标；本次未同步生成CSS、改动原生源代码或重建候选。现有网页tokens与新设计存在强调色差异，后续实施须同步并重新验收，旧证据不能关闭这些目标。

悬浮窗的区域分工、完整预览及菜单范围的确认状态见[交互规格](../design/WORK-WINDOW-INTERACTIONS.md)。最新色板产物及既有指针/覆盖层/设备缺口如下保留，资格不因文档迁移改变。

## B窗口核心重建（2026-10-13，492930）

最新色板候选为dam-8816c1fa125661e6：展开窗右侧HEX输入改为“添加”按钮及原生颜色浮层，用户选择不透明六位HEX。确认/取消/重复保护与整Host保存重开已从正式可访问控件验收；原备注/9成员/两色保留。浮层坐标指针输入未取得有效证据，物理鼠标/触控板取色仍BLOCKED_UX_ACCEPTANCE，详情见[色板记录](../../artifacts/window-candidates/color-selector-20261013/RESULT.md)。这不关闭前一轮原生模糊、按钮视觉退出及流畅性资格。

后续原版实测确认吸附使用真正窗内NSVisualEffectView，全部原按钮视觉退出/弹出恢复；当前B纯颜色overlay遗漏该效果，尚未实施或取得对应视觉资格。651张指定公开窗口图像及后台实际AppKit/Core Animation栈见[实时补证](../../artifacts/reverse-engineering/dropover-5.2.0/overlay-runtime-20261013/RESULT.md)。本轮仅调研，B二进制身份未变。

最新要求取代旧f55展开停靠/72×160胶囊体验资格。本轮仅在B工作副本实现：明确compact/expanded、同尺寸84%屏外停靠、12点内侧恢复、原始deltaX时长、可中断原生运动、私有关联回执及终态后Host保存，旧布局原文备份、异步有界诊断保留。最终dam-492930414aa9bcb7及原生5648ab9…已独立构建并核对实际身份。正式单屏CUA左右停靠、弹出、再拖、拖离、展开左右拒绝、关闭重开及整个Host停靠恢复已验，9成员/备注/两色/修订20保留；临时生产SQLite另验取消、保存失败和撤权。入口为B副本npm run start:work-b / profile-b / library-b-v2。

[完整证据与缺口](../../artifacts/window-candidates/core-rebuild-20261013/RESULT.md)：指定窗口连续采样约10fps，原版背景/标题原子drag未产生运动，无法获得慢/快/反向/中断对照；物理多屏、触控板和高帧率体验未验，父级1:1仍PARTIAL。旧进程已退出，仅新B候选在跑；普通默认软件、发布和AI/OCR未触及。以下为先前受测产品及候选的历史状态。

更新：2026-10-11文档整理；产品证据截至2026-10-10。本页只维护能力、启动、版本和限制。当前工作见 [TASK](../../TASK.md)，跨系列状态/剩余条件唯一入口为 [任务主台账](../tasks/TASK-REGISTRY.md)。

## 用户现在可用的范围

Mac本地优先素材工作区、普通Browser/Desktop共享Host、Copy/查询/人工编辑、适用2B模型标签/描述/OCR/一键分析、SigLIP2中英文/混合/以图、工作集/官方视频参考帧与独立PNG交付已有限定真实证据。T23公开库189图片图文覆盖/190词法；规模公开副本10018条、三批9新图18后台效果、1801.5秒观察、正规暂停/物理退出/同包重开及保护成立。

这些是固定平台/候选/素材范围的结果，不是全部模型、Provider、质量、规模、原生或发行资格。完整证据见 [Mac验收记录](../history/task-consolidation-20261011/handoff/AF-MACOS-20261010.md)。

## 普通入口

```sh
cd /Users/meigong/Documents/design-asset-manager-macos
npm run start:desktop -- --profile=/Users/meigong/Documents/DAM-public-macos-profile
# 或连接同一profile的唯一Host：
npm run start:browser -- --profile=/Users/meigong/Documents/DAM-public-macos-profile
```

复现已验普通未签名候选：

```sh
cd /Users/meigong/Documents/design-asset-manager-macos
".scratch/af-macos-20261010/package-page-fix-final/mac-arm64/Design Asset Manager.app/Contents/MacOS/Design Asset Manager" --dam-profile=/Users/meigong/Documents/DAM-public-macos-profile
```

先复用或正常退出已有同profile Host，禁止两个Host写同一活动库。npm入口使用`--profile`，直接.app使用`--dam-profile`。源码改变后的开发产物不能借此候选的旧资格。

“资料库管理”选择 `/Users/meigong/Documents/DAM-T23-macos-library`；工作模式有`T23 Mac 联合参考`与官方视频工作集。规模库是独立公开测试副本。端口/PID随运行变化，本页不保存旧进程为当前事实；IAB首次或Host重启后，从原生设置→高级维护→准备浏览器入口，在内置浏览器打开应用当次给出的`/launch`地址，建立独立会话，不复制账号凭据。

## 身份与消费者

| 项目 | 记录（产品证据截至2026-10-10） |
| --- | --- |
| 源码/分支 | 唯一上述目录 / `codex/macos-migration`；产品修复`c2e5646`，验收提交`a1faf93`；文档整理另记Git提交 |
| main基准 | `6b86ef05e558229e2bd87998101ca5678bc228cc`；未声称本轮刷新远端/合入功能 |
| 受测普通包 | `dam-175fb4d6af635d1d`，790输入，构建UTC2026-10-10T06:43:06.696Z；完整SHA见验收记录 |
| 平台 | Apple M4 / arm64 / macOS27.0 / 24GiB统一内存 |
| Node/npm/Electron | 25.8.0 / 11.11.0 / 30.5.1 |
| 原生依赖 | better-sqlite3 12.10.0（Electron ABI）/ Sharp0.34.5 |
| Pi | 0.99.1 / 固定Node24.21.0，真实seal/Main绑定；不得用Windows分发物替代 |
| Python消费环境 | `.scratch/macos-migration-20261009/python`，3.12.11，正式应用已消费，不能作为临时缓存删除 |
| Python依赖 | Torch2.14.1、Transformers4.57.6、NumPy2.2.6、ONNXRuntime1.23.2、RapidOCR1.4.4；[精确锁](../checkpoints/macos-migration-20261009/python-lock.txt) |
| 模型/运行包 | ModelScope Qwen3-VL 2B/4B Q4_K_M+Q8投影、SigLIP2、RapidOCR；固定b11429 Mac GGUF；实际适用资格按主台账 |

## 实际限制

后台在验收终态暂停；启动后的现场状态以正式界面为准。4B Metal有资源拒绝记录，8B本机未验，OCR漏行/空格及模型徽章细节误读保留质量弱项。30分钟观察含空闲、规模图片只有3种内容；91条索引阶段57–1028ms不等于所有交互P95或持续推理压测。27MB旧schema工程副本恢复不等于用户UI恢复。

真实断网、Windows原页压力、外屏、完整原生交付、完整窗口扩展和签名发行等状态只在主台账维护，不在本页再建待测表。窗口云上传/分享已取消；移动同步不是同一目标。Mac适用收敛不关闭WC01、A–F全平台、DualClient父#23、LocalAI父#24或商业父级，最新已核对main两平台CI仍失败；本轮未新验产品或远端状态。

## 按需接续

[模块接线入口](../agents/implementation-status.md) → 对应模块README；[任务主台账](../tasks/TASK-REGISTRY.md) → 相关原始证据；[历史索引](../history/task-consolidation-20261011/README.md)仅在需要因果/旧方案时读取。保留运行环境、资料、模型与其他WIP，不默认加载全部旧报告。

## 当前工作副本的窗口候选（2026-10-12）

用户授权的A/B两路线正在实施，状态PARTIAL，非上述旧候选的新资格。启动入口为当前工作副本的`npm run start:shelf-a` / `npm run start:work-b`，默认独立profile；源码与范围见[原生候选说明](../../native/shelf-candidates/README.md)，阶段证据见[比较记录](../../artifacts/window-candidates/COMPARISON.md)。原生接线、部分正式UI及保护回归已有证据；A完整1:1、B整体原生级体验、AI新增接线及Windows未完成。Mac已手动解锁，最新构建正式复验正常退出/重开、草稿取消保护和复杂面板尺寸；修复退出审查被页面modal遮挡。A最新构建正常退出/重开、Quick Look及停靠恢复通过。旧失败记录保留，不将旧截图转记到新代码。原记录将构建、原生 SHA 和运行范围指向 `artifacts/window-candidates/checkpoint.json`。该文件未随本次基线入库，无法据此复核。不替换此前受测普通包、不继承其PASS、不对外发布。

### B深度改造的当前检查点

2026-10-12用户已选B为主线、A保留参考。B已实现同窗原生网格、边缘吸附、直接文件承诺、Host自动保存与恢复、独立专注/真实笔记及受限成员工具。用户指出的展开局部拖入/多选缩为单项已分别修复；用户确认多选拖动保持，但接收文件尚未证明。最新整页拖入和输入/退出保护代码已构建，Mac自动锁定阻塞装载与正式复验，当前仍运行中间构建。桌面专用接收目录为`/Users/meigong/Desktop/DAM-B-接收测试-20261012-77a7`。精确下一动作与限制见[TASK](../../TASK.md)；不得把内部真实库、旧截图或拖动影像代替新构建的接收结果。

### B 原生候选验收续记（2026-10-12，5f8522）

当前测试候选dam-5f8522c6e415e0b9，入口npm run start:work-b与独立profile-b/library-b-v2。整窗拖入用户已确认；取消/错误反馈/真实图片点击焦点修复，正式生成原件、预览、兼容PNG、图像处理、9项ZIP与文件回读符合；备注与真实矩形笔记正常退出重开、引用移出不删原件再恢复已有9项已验。详细范围及未完成条件见[当前验收矩阵](../../artifacts/window-candidates/B-ACCEPTANCE-20261012.md)。菜单物理接收、视频参考帧、AI/OCR配置、跨屏及性能未关闭；B仍PARTIAL，普通默认版本不变。

### B吸附自行验收结果（2026-10-13，f55e18）

当前候选dam-f55e18f0df3e70b9，仍走npm run start:work-b与指定隔离profile/library。用户明确后续由Agent测试，本轮正式CUA紧凑左右吸附、弹出后再吸附、展开左右、点击恢复、拖离保留当前位置已通过；实时backend12个完整意图/命令/终态链及保存layout读回一致。详见[自行验收与原因分析](../../artifacts/window-candidates/B-DOCK-SELF-ACCEPTANCE-V7-20261013.md)。仅当前单屏吸附子目标PASS，父B及多屏/Spaces/连续帧、其他OS交接/视频/AI/OCR资格仍PARTIAL，不替换普通默认版本、不发布。
