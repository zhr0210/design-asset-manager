# #74 架构验证记录 · 2026-12-16

**建议继续做受控接入。暂不替换正式工作台，也不开放第三方执行。** 选区、双草稿和显式送审可以先行。两个阻碍默认混合搜索的实测问题是冷查询等待和空目标误报。实验 Host 证明小型契约可运行，尚未接入生产资料库的租约、SQLite、恢复和完整授权。执行方法见[运行说明](README.md)，比较口径见[实验规则](PROTOCOL.md)。[独立审查与修复](REVIEW.md)逐项列出初版偏差和复验。

## 现状审计和边界

在 fd899aba 上先以普通启动路径运行桌面和网页。Apple M2 Max、macOS arm64、Node 24.24.0、Electron 30.5.1、Chrome 159.0.8154.59。[原始摘要](results/baseline.json) 中 doctor、all、assistant、navigation、reconnect 均为 dam-0b467bcfcda63846。五轮独立临时配置分别核对 5、75、35、32、30 组证据。窗口和 Host 正常退出、临时目录已清理。页面错误和观察到的非预期请求计数均为零。仓库根目录执行 `env -u DEBUG -u PWDEBUG -u ELECTRON_RUN_AS_NODE ./.codex/skills/verify-dam/verify.mjs all`，替换最后一个参数复跑各项。证据在 .scratch/verify-dam 下按摘要中的 id 查找。

- [共享工作台](../../src/renderer/routes/Library.tsx) 通过 [命名客户端和 Local DAM Host](../../src/main/local-host/README.md) 进入同一业务处理器。原双端侧栏常显资料库、全部、文件夹、回收、设置和外观。上方有添加和独立助手，下方有查询、标签、方式、智能筛选和更多菜单。基线 all 第 21–34 组看到缺模型时仍查文字、重查和无匹配恢复。assistant 验证原有顺序和草稿，未跑正式推理。
- [正式检索](../../docs/subsystems/asset-discovery.md)由 useHostAssetSearch 发起。[文字工作流](../../src/shared/workflows/asset-discovery.workflow.ts)处理字段、确认标签和多词证据。[图文存储](../../src/main/retrieval-workspace/asset-retrieval-store.ts)按空间和视图过滤、保留前 200 个向量候选、用 1/(60+名次) 融合两路。实验复用文字投影、余弦、候选和 RRF 函数，没有在产品中换空间。
- [正式本机助手](../../src/main/assistant/README.md)已具备附件冻结、资源准入、客户端归属、流式停止和检查器送审。[正式推演事务](../../src/main/library-lifecycle/creative-notes.ts)处理版本、请求号和人工内容。实验只在临时目录整体替换 JSON 快照，不能承担正式事务和断电恢复。没有改动云端接口或消费者。普通检索不调用 Splash。实验 Gemma 运行器阻断网络，Splash 使用离线 Unix 套接字；没有进程级外发流量审计。
- [0483](../../docs/adr/0483-ai-plus-core-product-and-extension-boundaries.md)、[0484](../../docs/adr/0484-extension-contracts-and-deferred-agent-development-access.md)、[0495](../../docs/adr/0495-retire-focus-and-work-sets.md) 仍适用。核心持有身份、原件、收录、索引空间、AI 资格、授权、提交、回执及恢复。内置检索和视图保留默认实现，提供者只能在其合同内替换。浏览器、设计软件和 Agent 适配器为可选客户端。社区命令或面板需并存、按条件显示，默认视图互斥。合并低频维护入口，保留任务附近的范围与恢复。退役集合、历史数据和原有草稿不动。

## 工作台与失败恢复

[双端用例](workbench.test.ts)来自正常应用入口。悬浮区的「助手」和原顶部入口均只需一次点击。新布局让入口靠近问题和附件，减少常显导航项，但打开文件夹导航多一步。文件夹过滤仍在搜索区直接可用。设置固定在底部，固定操作位于上方。键盘可展开、切换、返回并恢复焦点。没有证据支持第三输入模式。设置分类只有实验说明、固定操作和插件选择，不替代正式维护页。

- 同一搜索在两个文件夹分别勾选，切换后改变勾选不改变本次附件。按更新才重取顺序。搜索回车受组字保护，助手只响应确认按钮。返回搜索保留查询、筛选、草稿与滚动。等待时保留现有结果，按下指针时保留原顺序并提示重新查询，过期查询按代次丢弃。取消、迟到、越权、切空库和失效引用由 [Host 行为测试](host.test.ts)核对。尚未覆盖实际输入法候选、跨进程断网和所有指针竞争。
- [双端实测](results/real.json)由 Electron 查询和勾选、两张合成图转为 JPEG 送 Qwen4-35B-A3B + Splash、检查器采纳、Chrome 重载回读。回车到首项可点 27.04 秒，至选完两图 27.08 秒，发送到检查器 39.56 秒，各一次。两端页面在本次交互期间观察到的外部请求为零。结果认出 DEW、MIST 及背景差异，但要求「只返回提示词」仍附描述。原文可编辑，不应自动写入。检查器可选第一张图的提示词或修改建议。两字段分别保存，第二张换版会阻止提交。完整来源持久化与生产级恢复仍待接入。
- 最初提交响应丢失后刷新无法核对。现以传输层在真实提交后丢弃响应，刷新可查原回执。另一端旧建议显示当前内容并保留草稿。提交请求在到达前丢失时，查到 pending 后允许再确认同一提案。任务状态查询中断可核对原任务，不会再次发起推理。拒绝、重查、重开版本只增加一次及原图 SHA-256 不变另经 Host 测试。只在同一标签页保留已获提案号的草稿；关页、进程中断、切换真实资料库后不承诺恢复。正式系统应沿用原草稿与票据，不能凭恢复内容重获权限。
- 视觉按 DESIGN 的底部浮层、窄导航、内容优先、整页设置和 INTERACTIONS 的反馈与焦点核对。1180×800 桌面、1280×720 网页及 420×720 深色网页可看到选区、版本、发送限制与按钮，底部为独立可滚动区。长回答在检查器内滚动。窄窗操作区占用较多画面。原型使用文字导航和网页材质，640×720 网页 CSS 放大到 125% 时曾丢失顶部导航，修复后已核对导航、设置与助手可见。未对齐所有图标、原生材质和系统缩放组合，未取得视觉定稿。截图保存在 .scratch/gallery 的 local-before、local-review、local-readback 和 dark-narrow。

## 检索与性能

[语料](corpus.ts)六幅独立生成的海报，ID 0–5 对应 DEW、MIST、PEACH、ORBIT、SOLEIL、LUNE。DEW 与 PEACH 同名不同内容。OCR 字段取绘制文字的真值，主色用 sharp 的 dominant 估计，未运行 OCR 识别或测量颜色比例。目标从图面定义手工标注，没有独立人员盲审。中文示例与两条描述相同，不能单凭它证明视觉理解。

[逐题排名、余弦、编码及内存](results/quality.json)使用 #37 已有 google/embeddinggemma-2，修订 f9972ac，CPU 768 维，SearchQuery 与 RGB 图文配置。六图和八问同一批离线编码，峰值 3,392,503,808 字节。三种策略用相同输入。单题 ms 只计已有分数下的 Host 排序。阈值 0.20 沿用预设，未在留出题上调参。废弃模型未纳入结果。

| 策略 | 正例 Hit@5 | MRR | 两个空目标中误报题数 | 错失 |
| --- | ---: | ---: | ---: | --- |
| 文字 | 5/6 | 0.833 | 0 | 英文绿瓶描述 |
| RRF | 6/6 | 1.000 | 2 | 帆船与未确认灵感均返回全部六张 |
| 先精确命中，再以阈值限制图文候选 | 6/6 | 1.000 | 2 | 与 RRF 各题次序相同 |

另用相同分数单测硬范围。限定主色 #182828 只剩 MIST。仅提供第一张图的真实分数时覆盖 1/6，MIST 仍凭描述命中。确认一条提示词后，同名 DEW 与 PEACH 分别读到 v2 和 v1。以上附加测试不计入预定分母，未实测生产索引损坏。

未确认建议未作为文字证据。语义仍可能召回无关图片，不能把近邻当成标签或事实。建议保留文字快路、精确身份和硬范围，已准备图文空间时异步展示可接受的补充结果，指针操作期间不要重排。先在更大独立语料校准空结果、部分覆盖和中英文召回。不能据此宣布阈值有效。实验每次冷查询重建六图，禁止照搬到正式交互。

[计时原始值](results/performance.json)以毫秒计。每轮同一 Host 上文字检索，10,000 条独立 ID 循环复用六幅合成图，前 100 行返回。三组新目录，每组同目录重启一次，关闭、启用、崩溃顺序固定。首启从创建实验 Host 到两个窗口就绪后桌面首个可点项，包含生成语料。峰值 633472 KiB 为 Node 进程，未含所有子进程。可点时延包括 Playwright 操作，滚动到观察到滚动量变化。p95 与最坏值相同源于小样本和最近秩取法。

| 观测 | n | p50 | p95 / 最坏 | 超预算 |
| --- | ---: | ---: | ---: | ---: |
| 正式空配置到打开按钮 | 5 | 1187 | 4071 | 1 |
| 正式同目录重启 | 1 | 927 | 927 | 0 |
| 实验新目录 / 重启 | 各 3 | 1274 / 1176 | 1747 / 1232 | 0 / 0 |
| Host 关闭插件 / 启用 / 崩溃后 | 各 12 | 15 / 13 / 13 | 19 / 15 / 17 | 均 0 |
| 提交到可点，顺序同上 | 各 12 | 79 / 93 / 73 | 105 / 195 / 85 | 均 0 |
| 滚动，顺序同上 | 各 12 | 24 / 24 / 24 | 38 / 27 / 30 | 均 0 |
| 启用并切换 / 故障回退 | 各 6 | 51 / 25 | 61 / 26 | 0 / 0 |

[同机万条文件名对照](results/comparison.json)另在 Electron Node 20.16.0 内交替调用正式 ActiveLibraryHost 和实验 Host。正式 Host 新建隔离库，由仓库夹具生成生命周期和收录关系，重建文字索引 2447 ms。初次只造素材行时正式查询为 0，补全关系后两边分别返回 1667 与 3334 项、首 100 项。两侧各 12 次，正式 p50 12.83、p95 和最坏 15.01 ms，实验 11.99、19.15 ms。超过 200 ms 均为 0。正式索引与原型扫描的返回投影、存储格式不同，原型还有 OCR 等字段，只有 ID、文件名和查询顺序配对。正式基线没有同一物理库、相同启动终点和同样的扩展组合。上述数据不能用于宣布新布局更快。单次真实模型搜索大幅超过 500 ms 的探索预算。

## 扩展接入与证据界限

- [公开协议样例](results/sample.json)在新目录复制公开类型、参考插件和驱动，执行一个 Node 命令。Worker 启动到命令验证 15.5 ms，不含人工开发。参考插件通过声明和事件请求预览、贡献命令和清单布局，由插件计算行标签与缩略图宽度，宿主检查条数、尺寸和布局代次后渲染。卸载后恢复内置画廊，保存的修改建议可回读。启用后需用户选择默认视图。桌面和网页的主体可在故障后继续使用。测试了不兼容和扩权声明拒绝、崩溃回退、网页独立窗口按序重开及停用关闭。未验证跨重启恢复、任意视图代码、卸载后完整升级路径、签名与 CPU/内存硬隔离。Worker 的 CSP 和启动超时不足以授权第三方运行。
- [Chrome MV3](results/extension.json)在受控页面临时分析得到 MIST 后取消，仍为 6 项。再次选中临时图，Qwen4 仍回答 MIST，送审前仍为 6，批准后 7，来源读回一致。[Blender](results/blender.json)实际把 400×500 PNG 副本置入平面材质，另存 200×250 派生图，回传并核对父摘要和原件。机器有 Photoshop，但未找到可用的 UXP 开发加载环境，未向个人安装写插件。两项由独立脚本驱动批准，未验证可信审阅界面。
- [MCP stdio](results/harness.json)使用官方 SDK 1.32.2 客户端启动真实子进程，发现六个工具、获取图片资源、启动双图任务、提交提案并读到 pending。模型文本没有工具执行权。[内存传输对照](integrations.test.ts)验证可信批准、越权、撤销、切库与重连。stdio 自带单次合成 Host，未将其挂到已有桌面进程。浏览器扩展、设计软件和 Agent 分别使用同一实现的新合成库，并未同时连接同一正式库。
- [Eagle 生命周期](https://developer.eagle.cool/plugin-api/zh-cn/api/event)提供创建、退出和切库回调参考。建议按库代次发送失效及完整快照，主动释放订阅。当前插件验证选区序号、停用和页面退出，切库只在 Host/客户端层验证。[MCP 传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)的 stdio 适合单一受控父进程，Streamable HTTP 适合已有多客户端 Host，但需要独立连接验证、会话恢复和撤销测试。[Chrome 原生消息](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)可减少通用回环入口，需为浏览器配套安装及来源约束。后二者未作实测比较。工具负责动作、资源传预览，模板不代替推理；内部助手出站不在此实验开放。

## 依赖顺序和放行条件

1. 用正式命名客户端适配公开类型，以现有租约、预览、Copy、创作事务及幂等回执为唯一提交方。迁移实验的双图版本校验、撤权排空和独立字段，补齐关页草稿。出现越权、重复提交、串库或原件摘要变化立即停用新入口，保留旧数据和正式恢复通路。
2. 先在双端验证收起导航、双草稿和明确送审。保持旧入口可回退。用真实输入法、放大、断线、换版和同库性能对照再决定布局。素材版本变化应冻结旧建议，提示重新核对，不能自动随选区改写。
3. 将 Gemma 作为独立空间准备、校验和补差，复用已校验向量。比较冷启动和常驻内存，再决定是否默认开启。Splash 继续显式发送、取消和模型资源核对。云端仍需另行决定发送内容、目的地与费用，不改变现有配置。
4. 先验证受限命令与声明式布局的兼容回退，再做跨进程资源限制、撤权、插件包签名和卸载。按需接入浏览器原生消息、UXP 与 MCP。独立第三方完成开发、升级与失败恢复前不承诺稳定 SDK。视觉取向、可替换上限、云端政策、支持期限和分发方式仍由产品负责人选择。

## 验证批次

仓库无统一 npm test。macOS 平台套件 npm run verify:platform:mac 通过，含 ci:governance、类型检查和构建。首次受 Electron Node 模式影响，第二次系统 Python 缺依赖，清除调试和 Node 模式并将本机 DAM 的 macos-ai-python 虚拟环境 bin 置于 PATH 首位后通过。检索 Host、排名、空间迁移、助手会话与审阅、创作笔记、双端路由和草稿共九个专项通过。三个路由专项按同一环境复跑，旧脚本依赖 Playwright 默认浏览器，缺少 1223，临时 PLAYWRIGHT_BROWSERS_PATH 使用本机 1255 复跑成功。实验 npm run check 和 npm test 独立执行。原型的 UI 与 Host 验证不授予正式构建新功能资格。

### 受测候选和执行清单

正式源码为 fd899aba，原型初次提交 8bd54022。复验针对该提交上的实验目录改动，未改生产源码、根依赖或发行目标。实验直接从 TypeScript 和静态文件启动，没有另制安装包。[受测文件摘要](results/candidate.sha256)可在实验目录用 `shasum -a 256 -c results/candidate.sha256` 核对。执行入口为 [launch.ts](launch.ts)、[electron.cjs](electron.cjs) 和 [stdio.ts](stdio.ts)。[发送前](results/local-before.png)、[检查器](results/local-review.png)、[网页回读](results/local-readback.png)、[窄窗](results/dark-narrow.png) 与 [放大](results/zoom-list.png) 均为合成库截图。

- 根目录分别执行 `npm run test-retrieval-host`、`npm run test-retrieval-ranking`、`npm run test-retrieval-space-migration`、`npm run test-assistant-session`、`npm run test-assistant-review`、`npm run test-creative-notes`。复跑 `npm run test-library-creative-notes`、`npm run test-library-view-draft-lifetime`、`npm run test-library-assistant` 时使用本机临时浏览器映射。上述专项最终退出 0。根目录原始日志位于 .scratch/gallery 中的 related.log、related-browser.log、platform-python.log。
- [运行说明](README.md)中真实模型的四条命令、设计软件、Worker 样例、双端性能计时及万条对照最终退出 0。Blender 报告 use_nodes 将弃用，本次置入、另存、原件核对通过。首次扩展分析结束后找不到取消，修复后重跑两次真实推理。MCP 真实子进程使用带 --local 的路径，不发真实提交。
- 实验 `npm run check` 与 `npm test` 最终退出 0，31 项通过。首次并行全套遇到文件夹切换时两个同名项仍在旧画面，改为等到可见命中数和范围更新后再勾选。新增指针测试曾因 ES2023 类型缺少 Promise.withResolvers 失败，实验包改用与本机 Node 24 对应的 ES2024 支持后复测。最终测试日志位于 .scratch/gallery/test-verified.log。测试内的输入法合成事件、取消迟到输出、传输中断均不等同于物理设备断网或真实系统输入法验证。
