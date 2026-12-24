# DAM 画廊实验室 · 0.2-experimental

[#74](https://github.com/zhr0210/design-asset-manager/issues/74) 的可丢弃验证环境。只在本机打开合成海报，不接入用户库。正式工作台、原有图文空间和云端连接不变。[实验规则](PROTOCOL.md) · [结果与迁移建议](REPORT.md) · [公开类型](sdk.ts)

## 运行

实测 macOS arm64、Node 24、仓库锁定的 Electron、Playwright、sharp 和已安装的 Google Chrome。先在完整仓库根目录按开发指南准备依赖。以下命令均在本目录执行。独立包只给实验用，未进入发行包。

```sh
npm ci
npm run check
npm test
npm start
```

最后一条打开一个 Electron 窗口和一个独立 Chrome 窗口，共用一座临时库。默认仅文字，缺模型时发送禁用。关掉桌面窗口或终止前台命令会清理本轮数据。Mac 上如已按 [#37 部署记录](../../docs/checkpoints/issue-37-20261216/README.md) 准备好 Google EmbeddingGemma 2 和 Qwen4-35B-A3B + Splash，可改用 `npm start -- --local`。只有此选项和下述明确标为真实模型的命令才运行推理，不安装模型，不读取连接配置。窗口可操作后后台预热六图，首次图文查询会等同一轮预热。输入新查询只编码缺少向量的图片与当前文字。同一有序素材快照的相同并发查询共享编码。进程意外退出后下一次查询会重新启动。纯文字和空查询不等待预热。

1. 在搜索框输入「暗色背景，中间是绿色透明瓶子的护肤广告」并按回车。按夜色、微光两个文件夹依次勾选 DEW 和 MIST。点击助手，核对图号、版本和执行位置。改变勾选后需点「按当前勾选更新」才更换附件。
2. 输入「按顺序参考两张海报，只输出一句中文反推绘画提示词，不要附带额外说明。」，点击确认发送。等待中可查看本机资源准入、加载、生成阶段与经过时间，有正文片段后可预读，随时可取消。助手里回车不发送。返回搜索或按 Esc 继续筛选，设置页可重排固定操作、启用参考插件并选择清单视图。
3. 将回答送到检查器，编辑后明确保存到第一张图的独立提示词或修改建议字段。另一端点重新查询或重新加载查看版本和内容，展开「提示词来源」或「修改建议来源」查看提问、模型、有序输入版本、正文是否有修改和人工确认状态。断线后先查回执。本标签页按库、素材和字段保存手改草稿。冲突后核对新版本，确认基准后再保存。刷新后核对原分析号或原提案号，过期需手动申请新会话。
4. 插件实验在「设置 → 插件与固定操作」。选择清单视图，勾选后可从导航菜单、固定入口、选区按钮或 Alt+P 预览，也可打开独立窗口。Alt+R 重新查询。快捷键在非编辑区域启用。停用、卸载或模拟崩溃均释放本次实例。卸载从本页移除提供者，刷新可重新安装内置样例，不删除磁盘文件。

## 搜索、翻页与配色

聚焦和失焦保留图片。换词期间旧图仍可见，勾选与详情暂停，回车才提交。清空关键词自动恢复当前筛选范围。相同条件再次提交保留页码和滚动位置，主动同步另一端修改请用「重新查询」。结果多于 100 张时用页码两侧箭头翻页。请求失败可修正条件或重试。

右栏按实测比例显示色带，点击某一段复制 HEX。点击色值胶囊筛选包含该色的图片，再点同色或顶部颜色按钮解除。颜色和文件夹、关键词可组合，导航「全部素材」清除筛选。只需查看色值时无需授予剪贴板权限。

## 单图检查与标签审阅

单击图片、卡片或标题打开右栏，键盘可聚焦卡片按 Enter。角标只改变勾选。双击图片、使用卡片的放大按钮或点右栏预览查看原尺寸 PNG。加减键调节缩放，0 回到原尺寸，F 适应窗口。图像超出画布后滚动查看，按住 Command 或 Ctrl 滚轮缩放。Esc 逐层返回。只检查单张素材。

本机标签功能另需 #37 的 MiniCPM-V 4.7 1B Q4_K_M、F16 投影和 b13360 引擎。使用 `npm start -- --local`，点「AI 反推标签」才会在 Gemma 预热结束后按需启动本机服务。默认启动禁用此按钮。关闭或切换侧栏会中止尚未完成的标签请求。固定 JSON 最多 8 个中文短词，目标为 6–8 个。完全恒定的图片不显示建议。标签可能误读，请人工核实。已生成的建议可以逐条采纳、忽略或全部采纳。忽略只清除此建议，重新分析可能再次出现。点击已确认标签在全部文件夹执行文字检索。修改标签产生新版本，另一端刷新后核对。旧版本附件必须重新核对。如遇失联，先刷新读取状态，避免重复提交。

`detail` 按需读取详情。`fullImage` 要求 details 和 copy，工作台通过会话和库代次保护的 /asset/ 路由取图。外部 details 授权单独不能取得原件。`inferTags` 要求 analyze 和明确同意，仅生成待确认建议。`editTags` 限可信工作台及 propose 权限，提交须携带当前版本，同步的 `applyTags` 只用于标签存于快照的实验库。两者使用会话内 UUID 去重，失效会话不能重放。建议不进入实验文字索引。

## 标签写入正式素材库

默认演示把标签存在画廊自己的快照里。以下入口改由正式 Host 保存标签，见 [#82](https://github.com/zhr0210/design-asset-manager/issues/82)。从仓库根目录运行，窗口关闭后清除本轮临时库。不带 `--local` 时建议来自固定替身。

```sh
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/Electron.app/Contents/MacOS/Electron scripts/run-ts-test.mjs experiments/gallery/formal-lab.ts
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/Electron.app/Contents/MacOS/Electron scripts/run-ts-test.mjs experiments/gallery/formal-lab.ts --local
npm run test-gallery-formal-tags
```

[适配层](formal-tags.ts)只在传入目录下的 `formal-library` 子目录建库，无法直接指向用户已有的库。

- 采纳和忽略逐条走正式的标签决定与回执，添加和删除走正式人工标签接口。标签以正式库读回的结果为准，`gallery.json` 不再保存标签，也不能脱离正式库打开。
- 「全部采纳」逐条提交。中途失败时，已提交的保留，界面显示库中现状并提示只保存了一部分。回执丢失但库中已符合要求时按成功处理。
- 忽略的标签在同一图片内容上不再出现。新一轮反推会替换旧建议。删除已采纳的标签后，它会重新成为建议。
- 首次忽略会备份并把库升级到 v11。实验库自动确认这一步，正式界面仍须先向用户说明。
- 旧快照的已确认标签会转入正式库，旧的待确认建议不转入，需要重新反推。
- 建议来源记为实验后端 `dam-gallery-lab`，不对应用户配置的连接。

## 再现实验

计时请在回归套件结束后按顺序单独执行。[报告](REPORT.md)保留另一次并行批次的异常值。可用 `shasum -a 256 -c results/candidate.sha256` 核对源码与配置。

```sh
sh run-sample.sh
npx --no-install tsx payload.ts
# 以下两项使用本机真实模型。第二项同时预热 Gemma，并将截图写入仓库 .scratch/gallery
npx --no-install tsx tag-bench.ts
npx --no-install tsx tag-demo.ts
npx --no-install tsx performance.ts
npx --no-install tsx compare-access.ts
npx --no-install tsx connectors.ts --cancel
npx --no-install tsx connectors.ts --interrupt
npx --no-install tsx connectors.ts --design
npx --no-install tsx harness.ts
```

万条文件名对照及同库对照须从仓库根目录运行以下命令，以匹配项目 SQLite 的 Electron ABI。脚本创建独立临时库，仅给该库填充测试元数据，重建索引后与实验 Host 交替查询，退出时清除临时库。

同库对照另需先用根目录的 `npm run build` 准备正式构建，默认以 48 张合成图对照两个桌面入口。最后一条另加 9952 条独立元数据和合成预览，验证万条同库点击。也可以去掉 GALLERY_SCALE，在 same-library.ts 后传 --10k。

```sh
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/Electron.app/Contents/MacOS/Electron scripts/run-ts-test.mjs experiments/gallery/compare-hosts.ts
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/Electron.app/Contents/MacOS/Electron scripts/run-ts-test.mjs experiments/gallery/same-library.ts
GALLERY_SCALE=10000 ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/Electron.app/Contents/MacOS/Electron scripts/run-ts-test.mjs experiments/gallery/same-library.ts
```

回到本实验目录。上面的样例命令只把三个公开文件放进新目录，用 Node 内置 Worker 和两个有序引用验证协议。performance 多次启动双端，测万条元数据。compare-access 在同一个实验 Host 上核对三种预览路径。connectors 的 --cancel 使用受控的延迟推理验证中途放弃。--interrupt 使用真实 Chrome 扩展和推理替身，延迟取消、丢弃送审请求与送审响应，分别核对未建案和已批准。--design 要求本机安装 Blender，后台以工厂设置运行，仅打开本轮生成的副本。harness 启动真实 MCP stdio 客户端，默认不启用模型。下列命令会实际用到 #37 的已登记本机模型。依次执行，以免多份模型抢占同一设备。每项结果写到标准输出，正式证据见 [results](results)。

```sh
npx --no-install tsx quality.ts
npx --no-install tsx real.ts
npx --no-install tsx harness.ts --local
npx --no-install tsx connectors.ts
```

- 检索由[实验会话](gemma-session.ts)管理一个本机进程，复用[固定清单](../../scripts/test-support/retrieval-packages.ts)和 [Gemma 图文运行器](../../scripts/test-support/embeddinggemma_probe.py)。模型在 ~/Models/DAM/google/embeddinggemma-2，解释器在 ~/Models/DAM/engines/gemma2/bin/python。仅在临时目录验证、加载。检索失败保留文字。当前实验库目录的 `.gallery-gemma-cache.json` 只存按 ID、版本、原图 SHA-256、固定模型修订和 jpeg-640 配方组合的向量。普通启动每次创建并清理临时库。只有复用同一个实验库目录时才复用磁盘缓存，重开进程仍需加载模型。
- 真实双端和 Agent 测试通过 [Splash](../../src/main/assistant/splash-runtime.ts) 使用 DAM-Mac 的独立登记及可选准备记录副本。共用资源准入器，输入只给有序 JPEG 与问题，模型返回的工具调用不执行。UI 测试截图留在仓库 .scratch/gallery 内，勿分发真实会话。
- 浏览器扩展测试要求 Playwright 本地缓存已有 macOS arm64 的 Chrome for Testing。临时扩展只在受控回环页面激活，页面点选、取消、分析、送审由 Playwright 操作。扩展构建时才注入一次性端点范围，不能把源目录直接装入个人浏览器。浏览器、Blender 和 MCP 分别启动新的实验工作台。脚本在桌面或网页的「核对外部提案」查看图片、来源或内容后点击批准，另一端查验。也可运行 `npx --no-install tsx stdio.ts` 作为本机 MCP 服务，由操作者在随服务打开的工作台审查。

[标签基准](tag-bench.ts)默认只输出 JSON。运行 `npx --no-install tsx tag-bench.ts --select` 可重新标定，只有六张全部达标且纯白图最终为空的档位才入选。按最近秩 p50、最大耗时排序，将获选值原子写入 [实验配置](tag-budget.json)，下次启动加载。没有合格档则保留原设置。部署演示无需重复标定。

## 工作台如何加载预览

列表只传元数据。接近可见范围的图片通过同源 GET /preview/ 加不透明引用请求 PNG。工作台请求携带会话与库代次，单独复制 URL 无效。旧会话、其他窗口、换版、撤权、切库均会拒绝读取。刷新列表会中止旧请求。加载或解码失败时点「预览失败，重试」，换版后点右上方「重新查询」。插件、连接器和 MCP 的公开 preview 仍按原契约取图。预览限制在 320×400 内，调色板压缩只用于派生图。模型输入来自未改动的原件。

## 复测结果的口径

- [负载对照](payload.ts)以同一合成结果页重建旧版 PNG 内联、调色板 PNG 内联和仅元数据三种响应，输出 UTF-8 字节数，核对六张原件摘要。二进制读图另计。性能脚本要求首图已解码且可点击。

- [质量脚本](quality.ts)输出预热、14 次单问、同目录重开耗时与向量计数。前 8 行是原题，后 6 行是留出查询。比较时复用同一批新分数，原始矩阵按素材 ID 排列。文字精确身份、硬范围与语义门控各自独立。完整规则见[比较约定](PROTOCOL.md)。
- [双端脚本](real.ts)从真实窗口输入原题，检查冷启动反馈、热查询、双图推理片段、独立保存、来源和网页回读。截图在仓库的 .scratch/gallery。工作台测试另产出深色窄窗、125% 清单和设置等截图。已留证的运行结果见[报告](REPORT.md)。

## 接口与开发样例

SDK 边界是 [Client](sdk.ts)，调用方仅获得宿主签发的实例。以 [plugin.js](plugin.js) 为例，启动时提交 register 清单，版本须完全一致，声明 selection、preview、选区非空时可用的命令和 list 提供者。宿主校验后发送带单调序号的完整有序快照。丢弃迟到或重复序号，每次新快照替换旧引用。选中清单后宿主发送 layout 的代次和行数，插件返回等长的 rows 标签和 60–140 像素缩略图宽度。命令只回传本轮引用，宿主展示图片。插件看不到 DOM、原始会话和磁盘路径。停用时终止 Worker，销毁引用与窗口。漏收后可请求 snapshot。面板和独立窗口逐一通过 Host 验证选区版本，只清除明确换版的勾选。读取中断后保留选区供重试，关闭面板后丢弃迟到的预览。重新启用获取全量快照。library 事件使旧引用失效，切库时宿主直接清空面板并终止实例，不依赖插件收到通知。开发时先运行空目录命令，再在隔离的工作台设置中启用，查看注册状态、选区预览、重开和故障回退。只允许维护者审阅过的本地样例，禁止装载第三方代码。当前宿主只理解一套声明，尚未证明任意布局可替换。

| 权限 | 消费方行为 | 失效和恢复 |
| --- | --- | --- |
| search、preview | 名称、确认标签、描述、OCR、人工提示词及画面排序。先限定文件夹及原主色或色板 HEX。offset 指定从零开始的偏移量，每页返回最多 100 行、实际范围与图文覆盖。预览限制在 320×400 内 | EXPIRED 时重新申请会话，STALE 时重新查询并核对版本。旧引用不可转交另一端。插件每次展示预览前重新通过 Host 核对引用 |
| details、copy | 前者附带笔记、来源、提示词，后者单独授予原尺寸 PNG 副本 | 只给明确需要的消费者，不向 MCP 代理提供 |
| analyze | 主动传入一至两张图和问题，显式同意后启动。调用方可预先生成 UUID 作为 requestId，同一会话同号同输入只启动一次，异参拒绝。核对或取消未到达的请求会使该号失效，轮询 running、done、failed、cancelled。可选 stage、elapsedMs 与 partialText 分别表示阶段、毫秒与尚不可送审的片段 | 不可用时禁止云端回退。取消或撤权不再接纳结果。取消状态表示逻辑取消，进程资源另由运行器回收 |
| stage | 受限 PNG 与 HTTP 来源或同会话父引用，经解码后临时保留，discard 放弃，offer 接受可选的提案 UUID，仅送审 | 不是路径输入。父版本过期不得覆盖。临时素材不会出现在搜索中。扩展先生成提案号，断线只查原号，查无记录后经用户明确操作另生成新号 |
| propose、receipt | 提示词或修改建议绑定目标与可选第二张素材版本。调用方只能查询本身份的提案和回执 | expired 为会话过期且未提交，pending 等待审核，rejected 为拒绝，conflict 保留草稿，有 details 才附带冲突字段原文，unknown 需核对，committed 才已保存。调用方先生成提案 UUID，传入 requestId，可另传已完成的 analysis 任务号。断线先以原号查回执，同会话查无该提案时作废迟到请求。重复确认返回原结果 |
| 可信审查 | 桌面或网页可按提案号核对待审项与已处理结果。仅宿主可执行 review，匹配权限和当前版本后整体替换实验快照 | 无任意 IPC、SQL、路径或模型工具转发。生产接入必须回到现有事务、租约、草稿与审计机制 |

错误 DENIED 表示未授予，CONSENT 需要显式同意，NO_MODEL 表示缺运行资格，LIMIT 或 INVALID 需缩减或修改输入。0.2 加入面板、重读与切库事件，0.1 插件因清单版本不兼容回退内置。版本升级先做独立能力对照，新增权限重新审查，拒绝或不兼容时保留内置行为。稳定期、迁移窗口与分发渠道未承诺。
