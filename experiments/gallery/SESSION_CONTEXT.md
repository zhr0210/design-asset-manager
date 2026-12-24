# #74 · Gemini 接管与实验记录

[阶段五](#phase-five) · [阶段三收官](#phase-three) · [阶段二实施与复测](#phase-two) · [本轮报告](REPORT.md)。下方阶段一正文、行号、分数及文件清单均冻结在 7d768eff。

## 阶段一审计快照

2026-12-17 · 仅供本轮交接。以下路径相对 experiments/gallery，主仓路径另标。原始规格、源码与数据继续为各自权威。未执行应用、模型或测试，未操作正式库、配置或下载权重。末轮 58 项通过来自 REPORT.md:92–97，当前仅重核 candidate.sha256 中 42 项摘要。

## 交接与边界

- [原会话](https://app.t3.codes/threads/76beb460-f399-47b8-81e8-ba41c0c99a55/b3d8b3df-25e3-4586-ab14-ae13df7cd540) · zhr0210/design-asset-manager · t3/issue-74-implementation · /Users/zhaunz/.t3/worktrees/design-asset-manager-macos/t3-833fc995-b27b1071bcfb5244
- fd899aba → 8bd54022 → 5204bd12 → fa623baf → 6b40162a → 7d768eff。Gemini 主导架构、诊断、检索与推理算法、信息架构和最终验收。Codex gpt-6.3-astra (medium) 负责本机审计、上下文、按后续方案实施和本机回归。本轮止于两份相同快照，下一步等 Gemini 的代码与视觉规格。
- 目标为设计师打开可直接体验的极简画廊、悬浮统一输入、本地语义找回、有序多图反推、检查器分字段保存、开放扩展闭环和可复现架构报告。用户反馈 7d768eff 体验非常糟糕。Gemini 初审归因为表单化界面、重复低信息样图、冷编码与空目标误报、长推理反馈不足、手写状态与主仓视觉割裂。以下区分反馈、已存证据与待验证方向。
- 限独立实验及合成语料。仅复用 #37 Google EmbeddingGemma 2、Qwen4-35B-A3B + Splash。禁止 CLIP、Qwen3-VL、下载权重、改变正式 DAM 入口、用户连接配置或正式库。保留防误发、选区与附件分离、草稿隔离、全附件版本核对、断线查原号、撤权/切库失效、原件摘要不变。测试通过不能替代视觉、行为与失败恢复的分别验收。

## 1 · 检索证据

quality.ts:5–20 手标目标与一次批处理，22–49 复用矩阵计排名。results/quality.json 的 scores 原精度如下，列为语料 ID，粗体为手标目标。负例只指此题未标目标，并非通用不相关真值。

|查询|0 DEW|1 MIST|2 PEACH|3 ORBIT 82|4 SOLEIL|5 LUNE|
|---|---:|---:|---:|---:|---:|---:|
|dew.png|**0.7156345906093549**|0.6462096170174999|**0.597857060386126**|0.5846136041640214|0.5817933707006744|0.5816025447557631|
|暗色背景，中间是绿色透明瓶子的护肤广告|**0.6981893436530083**|**0.6875654670243493**|0.6230725528078317|0.5656776906767783|0.5449175476148473|0.566117776281309|
|82|0.55345826813487|0.5986607493718965|0.5759703929019864|**0.7005871723270879**|0.5866984398481115|0.5773986473465752|
|月亮|0.5324360287638253|0.5556169170516485|0.5375777745595874|0.6179871567232078|0.597688657226791|**0.6573407349683653**|
|green cosmetic bottle on a dark background|**0.7348982906399**|**0.7250290894785273**|0.6435690948460628|0.5653286008163665|0.5370957374880967|0.5629610200820901|
|帆船与海鸥|0.5073333933348929|0.5245088638985015|0.5090097151628471|0.5441886159414484|0.5620276296554669|0.5428006732789765|
|天文|0.5263821106754168|0.5387220748096757|0.5070731012118076|**0.5834375030154161**|0.5609693544489209|0.5576887023789413|
|未确认灵感|0.5757197047954588|0.6090937614989446|0.5689917640454734|0.601060860717211|0.5948656289361411|0.5859453901787398|

- 正例 n=9，0.5834375030154161 – 0.7348982906399，均值 0.677838。
- 有目标题的非目标 n=27，0.5070731012118076 – 0.6462096170174999，均值 0.571381。
- 空目标题 n=12，0.5073333933348929 – 0.6090937614989446，均值 0.560462。
- 非目标合计 n=39，0.5070731012118076 – 0.6462096170174999，均值 0.568021。

48/48 高于 0.20。文字 Hit@5 5/6、MRR 0.833，漏英文，空题误报 0/2。RRF、guided 均 6/6、1.0，空题各 2/2 误报且各返六张。Hit@5 只看首个相关项。天文正例 0.583438 低于未确认灵感的 MIST 0.609094，dew.png 的同名 PEACH 0.597857 也低于非目标 MIST 0.646210。全局单阈值无法完美分离这些图文对。文字、硬范围与语义拒答需分别评价。阈值、名次差或分布校准均需独立语料验证，不能在八题上选参后宣称泛化。host.test.ts:257 起显式测试 0.199/0.200/0.201，调整策略时同步审查该测试与保留文字命中的保证。

### 端到端历史计时（秒）

|提交|回车→首项可点|回车→勾完两图|发送→进入检查器|
|---|---:|---:|---:|
|8bd54022|未记|38.196|44.712|
|5204bd12|27.040|27.079|39.560|
|fa623baf|35.124|35.174|37.458|
|6b40162a|36.174|36.225|56.014|
|7d768eff|36.174|36.225|56.014|

来源为各提交 results/real.json 和 real.ts:18–42。后两行同一记录。交接的 27.04–38.20 混合两个终点，39.56–44.71 是前两版记录。REPORT.md:19 说明末轮有并行回归。均不能作为单函数计时或稳定分位数。

1. ui.js:114–146 → launch.ts:46–68 → host.ts:376–405 等待 rank，前后核权并检查库快照。ranking.ts:11–29 仅非空且非 text 且注入 similarity 时调用。文件夹/颜色先限候选，但回调只收到 query。launch.ts:25–43 在 --local 时固定启动六图，每问仍传完整 examples 和一条 query。新增收录不会自动出现在这份映射中。
2. local.ts:19–48 每次建临时目录，主仓 scripts/test-support/retrieval-packages.ts:62–80 逐文件复制和 SHA-256 校验，转 JPEG、4+2 图片及一批文本，刷新设备并调用 runEncoder。scripts/test-support/encoder-process.ts:30,64–94 每次 spawn Python，等待加载、响应和退出。余弦算完只返回分数和指标，finally 删除目录。没有跨查询图向量或常驻进程复用。
3. quality.json:1–16 是另一批六图八问，elapsed 32.626s，cold 14.527s（含加载阶段，load 2.912s 不再相加），图批 10.064/4.775s，文本 0.238/0.227s，释放 0.680s。不能将离线 trials.ms 当在线等待。即使缓存图片也要单测启动与内存代价，向量需绑定空间、模型修订、预处理、库和内容身份，换版与切库须校验。
4. ranking.ts:23–75 按有限分值计 coverage，RRF 全收，guided ≥0.2。文字取文件名、已确认标签、描述、OCR、已保存提示词，未确认建议不参与。两路并集，guided 精确文件名/标签加 1，叠加两路倒数排名，最多 100 项。编码失败降级。ui.js:100–145 同条件刷新保护指针与顺序，条件改变先清网格，旧代次丢弃。

## 2 · 助手、Host 与扩展

- assistant.js:16–52 冻结有序附件、显示缩略图和名称版本，显式更新。53–109 仅确认发送，写入任务号，250ms 轮询。local.ts:50–95 检查 Splash 与 Qwen4、最多两张、300s 超时、设备准入、取消和释放。loaded 只更新资源阶段，delta 只累加。sdk.ts:41 没有进度字段，UI 长时间停在准备中。若展示阶段需真实事件贯通，避免虚构进度。
- host.ts:301–375 校验同意、数量、问题、重复请求，保存有序输入，完成时重查全部对象和授权。416–465 提案校验字段、请求号、来源、首图 ID、第二图 ID/版本。124–169 审批时核对当前基准与伴图，冲突留稿，按号回执。首图可经人工核对重定基准，不能把原分析版本改写为新来源。171–241 管理授权、临时引用、失效与撤权。检查器和助手编辑、送审与批准分别独立。
- sdk.ts:1–91 版本 0.2-experimental。plugin-host.js:97–155 验证清单、代次、行数、标签长度和缩略图 60–140，187–200 独立窗复验后插图。connectors.ts:36–102 是受控样例，设计端取副本，MV3 路径校验 grant、来源、路由和固定 PNG，stage/discard/start/cancel/status/offer/lookup。host.ts:242–300 暂存与提案。mcp.ts:12–50 暴露 search/start/status/cancel/propose/receipt，批准仍属可信 Host。REPORT.md:73–86 记录 Worker、连接器、Blender、MCP 与未交付项。没有生产 SDK 或任意第三方执行保证。

## 3 · 视觉与工程对照

- 历史截图 results/local-before.png 可见首行四图、角落原生复选框、文件夹版本与模型分数色值常显，第二行只露出顶部。index.html:11–68 同列放 header、grid、dock，两个输入交替显示，筛选与对照常驻。style.css:1–73 自设明暗、14px/1.5、统一控件，122–175 固定 4:5、16px 圆角、21px 勾选框及占布局空间的毛玻璃面板。已有 blur(20px) 和 42px 附件图，主问题是层次和空间分配。ui.js:63–99 直接拼接长说明。plugin-host.js:190 的 about:blank 仅用于插件独立预览，未带入主窗样式。
- corpus.ts:5–13、29–53 用两套 400×500 SVG 构图套六色，前三瓶身、后三圆与波浪，统一白字在浅底对比不足。14–28 sharp 算主色、320×400 内预览和原件 SHA。可用确定性多层 SVG 分别设计玻璃折射、香氛、星轨、日出和月相，保留 ID 顺序、同名异图、文件夹、标签、OCR 文案、brief 和未确认建议。建议保留基准集另做展示变体。换像素会改变摘要、主色、向量及推理，需重做对应证据，不能挪用旧矩阵。
- 主仓 src/renderer/components/gallery/tokens.css:1 浅/深 canvas #f5f5f7/#17191f，surface #fff/#23262e，ink #1d1d1f/#f3f4f8，muted #707070/#b9bdc9，border #d6d6d6/#494e5b，accent #0071e3。glass-control/popup/capsule 浅色透明通道 .40/.48/.27，深色 .48/.58/.32。styles/app-design.css:1–54 以 html.app-design.dark 映射，玻璃 blur(24px) saturate(1.02)，阴影 0 7px 26px rgba(22,28,38,.055)。gallery.css:3–4,28,31–32 局部材质 blur(20px) saturate(1.12)，浮层阴影 0 18px 48px rgba(25,30,50,.16) / #0005，底栏绝对定位。BottomDock.tsx:41,67–90 区分反馈、弹层、输入法与键盘焦点。实验只跟随系统深浅，未消费主仓主题。
- DESIGN.md:126–181,205–229 系统字体和苹方回退，正文 13/1.6，网格标题/次信息/图签 12/11/10，间距 4 基数、8/12/16/24/32/48，圆角 10/16/20/24/9999，图 21、导航 15，网格横20纵26，底栏左28右60下18，搜索高42、整行约62。素材主导，卡片轻边界，浮层分离。网页模糊不等于原生玻璃。
- docs/design/INTERACTIONS.md:53–57,73–87 整页设置与返回恢复，底部集中搜索、筛选，维护细节按需展开，进度、失败、覆盖限制与降级原因可见。首次失败、无匹配与刷新保留分开。docs/code-standards.md 要求沿 Client→Host→执行/提交→回读检查双端和同契约调用者，异步结果核身份与代次，真实验收分开记录。
- ADR 0483 已接受，AI+ 核心与人工可用性并存，测量、观察、推演、确认及来源分离。0484 已接受的目标架构为版本化最小能力，插件/连接器/Agent 不能直写原件或绕过 Host。0495 已接受，退役专注模式、工作集和集合悬浮窗，旧数据兼容。临时附件和受限预览不恢复内置集合。0483 的历史工作集引用受后续决定限制。


## 4 · UI 契约

58 个 node:test 声明分布为 workbench.test.ts 34、host.test.ts 21、integrations.test.ts 3。工作台文件含纯关闭清理用例。未发现该文件直接以 CSS ID、class 或 locator 定位。图标化只留 aria-label 会破坏 getByText 与 allTextContents。

- 8–49、75–158 搜索素材和提问 textbox、文件夹 select 夜色/微光、勾选 文件名 checkbox、list 本次附件、region 素材。顺序、草稿、焦点、滚动、输入法、Enter 防误发、Escape、回读。420×720 深色无横溢，重排后 navigation 按钮文本严格为导航、刷新、全部、设置。
- 51–73、160–224、349–393 清单视图 list、行标签、dialog 内 img 和独立窗 alt 顺序、停用/崩溃回退。640×720 zoom 125% 下导航、设置、助手垂直可见，页面无横溢。
- 109–135、226–347、446–565、620–692、720–738、873–926 取消/重查不重发、第二附件过期、dialog 内 status、保存字段 prompt/revision、动态标签推演提示词/修改建议、草稿和冲突基准、回执与授权。395–429、694–718、843–871 指针与换版。567–618、646–665、740–841、928–977 外部批准、撤权、旧响应、快捷键、切库、清理。
- 可调整网格尺寸、色彩、图形、阴影、动效与容器，须保留可达性与状态语义。文案或结构变更同步改实际消费者，包括 real.ts、performance.ts、same-library.ts、review-driver.ts。ui.js:55,123,175 用 grid 内所有 input 的 value 作 ref，plugin-host.js:14,21–25,131–148 假定一项一直接子节点、figcaption、.list、.row-label 和 --thumbnail。session.js:31、commands.js:26、assistant.js:48 依赖 dialog[open]。inspector.js:25 动态更新标签。

静态 ID（原顺序）

`#workspace` `#toggle` `#folders` `#reset` `#menu` `#pins` `#settings` `#count` `#clear` `#contribution` `#separate` `#inbox` `#grid` `#dock` `#filters` `#folder` `#mode` `#coverage` `#refresh` `#assistant` `#update` `#back` `#attachments` `#model` `#job` `#review` `#query` `#search` `#ask` `#question` `#send` `#resume` `#cancel` `#error` `#renew` `#inspector` `#field` `#target` `#suggestion` `#retryVersion` `#rebase` `#bind` `#draft` `#receipt` `#save` `#lookup` `#dismiss` `#external` `#offers` `#exitOffers` `#preview` `#preferences` `#return` `#models` `#commands` `#enable` `#controls` `#choose` `#builtin` `#disable` `#uninstall` `#crash` `#pluginStatus`

### 工作台测试逐行索引（原行号）

保留定位、按钮辅助调用、断言、可见性、键盘和布局相关行，完整上下文见原测试。

```text
   8 test('desktop and browser retain query, order, focus, scroll and drafts. Reviewed work reopens on the peer', async (t) => {
  14 const button = (name: string) => page.getByRole('button', { name, exact: true })
  15 const input = page.getByRole('textbox', { name: '搜索素材' })
  16 const folder = page.getByLabel('文件夹')
  18 await input.press('Enter')
  19 await page.getByText(/2\/2 张.*文字 6 张/).waitFor()
  20 await folder.selectOption('夜色')
  21 await page.getByText(/1\/1 张.*文字 3 张/).waitFor()
  22 await page.getByRole('checkbox', { name: '勾选 dew.png' }).check()
  23 await folder.selectOption('微光')
  24 const mist = page.getByRole('checkbox', { name: '勾选 mist.png' })
  26 await button('助手').press('Enter')
  27 const question = page.getByRole('textbox', { name: '提问' })
  30 assert.match(await page.getByRole('list', { name: '本次附件' }).innerText(), /dew.png.*mist.png/s)
  31 await button('返回搜索').press('Enter')
  32 assert.equal(await input.inputValue(), brief)
  33 assert.equal(await folder.inputValue(), '微光')
  34 await button('助手').click()
  35 assert.equal(await question.inputValue(), '反推提示词')
  36 await button('返回搜索').click()
  37 await button('设置').press('Enter')
  38 await button('返回画廊').press('Enter')
  39 assert.ok(await button('设置').evaluate((el) => el === document.activeElement))
  42 await desktop.getByText('助手', { exact: true }).click()
  43 await desktop.getByText('确认发送', { exact: true }).click()
  44 await desktop.getByText('送到检查器').click()
  45 await desktop.getByText('确认保存').click()
  46 await desktop.getByText('已保存', { exact: true }).waitFor()
  48 await web.getByText('冷绿玻璃，逆光拍摄', { exact: true }).waitFor()
  51 test('a selected view contributes a contextual preview and falls back after crash or disable', async (t) => {
  56 const click = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true }).click()
  57 await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  58 await click('设置')
  59 await click('插件与固定操作')
  60 await click('启用参考插件')
  61 await click('使用清单视图')
  62 await click('返回画廊')
  63 await page.getByRole('list', { name: '清单视图' }).waitFor()
  64 await click('预览所选')
  65 await page.getByRole('dialog').getByRole('img', { name: 'mist.png' }).waitFor()
  66 await page.keyboard.press('Escape')
  67 await click('设置')
  68 await click('模拟崩溃')
  69 await page.getByText('已恢复内置画廊').waitFor()
  70 await click('返回画廊')
  71 await page.getByRole('region', { name: '素材' }).waitFor()
  72 assert.equal(await page.getByRole('button', { name: '预览所选' }).count(), 0)
  75 test('keyboard pins can be reordered, narrow dark layout keeps controls in reach, composition never sends', async (t) => {
  80 await web.setViewportSize({ width: 420, height: 720 })
  81 await web.emulateMedia({ colorScheme: 'dark' })
  82 const press = (name: string) => web.getByRole('button', { name, exact: true }).press('Enter')
  83 await press('设置')
  84 await web.getByText('插件与固定操作').click()
  85 await press('固定 全部')
  86 await press('固定 刷新')
  87 await press('上移 刷新')
  88 await press('返回画廊')
  89 const rail = web.getByRole('navigation')
  90 assert.deepEqual(await rail.getByRole('button').allTextContents(), ['导航', '刷新', '全部', '设置'])
  91 const q = web.getByLabel('搜索素材')
  92 await web.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  95 assert.equal(await web.getByRole('checkbox').count(), 0)
  96 await web.getByText('回车搜索', { exact: true }).waitFor()
  97 await q.press('Enter')
  98 await web.getByText(/1\/1 张/).waitFor()
  99 await press('助手')
 100 const question = web.getByLabel('提问')
 102 await question.press('Enter')
 104 assert.equal(await web.getByRole('button', { name: '送到检查器' }).count(), 0)
 105 assert.ok(await web.getByRole('button', { name: '确认发送' }).isEnabled())
 106 assert.equal(await web.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
 109 test('a dropped commit response recovers the same receipt after reload, without overwriting the peer draft', async (t) => {
 114 await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 115 await page.getByRole('button', { name: '助手' }).click()
 116 await page.getByLabel('提问').fill('反推')
 117 await page.getByText('确认发送').click()
 118 await page.getByText('送到检查器').click()
 121 await desktop.getByLabel('推演提示词').fill('桌面新稿')
 127 await desktop.getByText('确认保存').click()
 128 await desktop.getByText(/结果未知/).waitFor()
 130 await desktop.getByText('查回执').click()
 131 await desktop.getByText('已保存', { exact: true }).waitFor()
 132 await web.getByRole('button', { name: '确认保存' }).click()
 133 await web.getByText(/内容冲突.*桌面新稿/).waitFor()
 134 assert.equal(await web.getByLabel('推演提示词').inputValue(), '双端草稿')
 137 test('offline fallback, pinning, viewport and Escape preserve the visible scroll anchor', async (t) => {
 142 await page.setViewportSize({ width: 640, height: 500 })
 143 await page.getByLabel('搜索素材').fill('dew.png')
 144 await page.getByLabel('搜索素材').press('Enter')
 145 await page.getByText(/图文未就绪.*文字 6 张/).waitFor()
 146 await page.getByLabel('搜索素材').fill('')
 147 await page.getByLabel('搜索素材').press('Enter')
 148 await page.getByRole('checkbox', { name: '勾选 moon.png' }).check()
 149 const grid = page.getByRole('region', { name: '素材' })
 150 const anchor = await grid.evaluate((el) => el.scrollTop)
 151 assert.ok(anchor > 0)
 152 await page.getByRole('button', { name: '助手' }).click()
 153 await page.keyboard.press('Escape')
 154 await page.getByLabel('搜索素材').waitFor()
 155 await page.getByRole('button', { name: '设置' }).click()
 156 await page.getByRole('button', { name: '返回画廊' }).click()
 157 assert.equal(await grid.evaluate((el) => el.scrollTop), anchor)
 160 test('unsupported plugin versions and requests for more rights fail closed, with built-in controls preserved', async (t) => {
 165 await page.getByRole('button', { name: '设置' }).click()
 166 await page.getByText('插件与固定操作').click()
 168 ['1.0', ['selection', 'preview']],
 169 ['0.2-experimental', ['selection', 'preview', 'write']],
 191 await page.getByRole('button', { name: '启用参考插件' }).click()
 192 await page.getByText('已恢复内置画廊').waitFor()
 193 assert.equal(await page.getByRole('button', { name: '使用清单视图' }).count(), 0)
 197 test('ordered selection reopens in its own preview window and closes when the provider is disabled', async (t) => {
 202 const click = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true }).click()
 204 await page.getByRole('checkbox', { name: '勾选 ' + name + '.png' }).check()
 205 await click('设置')
 206 await click('插件与固定操作')
 207 await click('启用参考插件')
 208 await click('返回画廊')
 211 await click('独立预览')
 213 await preview.getByRole('img', { name: 'mist.png' }).waitFor()
 214 assert.deepEqual(
 215 await preview.getByRole('img').evaluateAll((images) => images.map((img) => img.getAttribute('alt'))),
 216 ['moon.png', 'mist.png'],
 220 await click('设置')
 221 await Promise.all([preview.waitForEvent('close'), click('停用')])
 226 test('both windows cancel a running request, keep the draft and remove access from the address bar', async (t) => {
 234 await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 235 await page.getByText('助手', { exact: true }).click()
 236 await page.getByLabel('提问').fill('草稿')
 237 await page.getByText('确认发送').click()
 238 await page.getByText('取消任务').click()
 239 await page.getByText('已取消', { exact: true }).waitFor()
 240 await page.getByText('返回搜索').click()
 241 await page.getByText('助手', { exact: true }).click()
 242 assert.equal(await page.getByLabel('提问').inputValue(), '草稿')
 243 assert.equal(await page.getByText('送到检查器').isVisible(), false)
 244 assert.equal(new URL(page.url()).hash, '')
 248 test('an edit to the second attachment blocks saving the derived draft to the first', async (t) => {
 254 if (page === desktop) await page.getByRole('checkbox', { name: '勾选 dew.png' }).first().check()
 255 await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 256 await page.getByText('助手', { exact: true }).click()
 257 await page.getByLabel('提问').fill('描述')
 258 await page.getByText('确认发送').click()
 259 await page.getByText('送到检查器').click()
 261 await web.getByRole('button', { name: '确认保存' }).click()
 262 await web.getByText('已保存', { exact: true }).waitFor()
 263 await desktop.getByText('确认保存').click()
 264 const feedback = desktop.getByRole('dialog').getByRole('status')
 265 await feedback.getByText(/.+/).waitFor()
 266 assert.match(await feedback.innerText(), /附件已换版/)
 267 assert.equal(await desktop.getByLabel('推演提示词').inputValue(), '双图描述')
 269 await web.getByText(/dew.png.*夜色.*v1/).waitFor()
 272 test('a pending review after a lost request resumes only with explicit confirmation', async (t) => {
 277 await web.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 278 await web.getByText('助手', { exact: true }).click()
 279 await web.getByLabel('提问').fill('描述')
 280 await web.getByText('确认发送').click()
 281 await web.getByText('送到检查器').click()
 285 await web.getByRole('button', { name: '确认保存' }).click()
 286 await web.getByText(/结果未知/).waitFor()
 289 await web.getByText('查回执').click()
 291 .getByRole('dialog')
 292 .getByRole('status')
 293 .getByText(/pending|等待确认/)
 295 assert.ok(await web.getByRole('button', { name: '确认保存' }).isEnabled())
 296 await web.getByRole('button', { name: '确认保存' }).click()
 297 await web.getByText('已保存', { exact: true }).waitFor()
 299 await web.getByText(/mist.png.*v2/).waitFor()
 302 test('search reports failure and a refreshed version no longer counts as an old selection', async (t) => {
 308 await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 310 await a.getByText('助手', { exact: true }).click()
 311 await a.getByLabel('提问').fill('描述')
 312 await a.getByText('确认发送').click()
 313 await a.getByText('送到检查器').click()
 314 await a.getByText('确认保存').click()
 315 await a.getByText('已保存', { exact: true }).waitFor()
 317 await b.getByRole('button', { name: '重新查询' }).click()
 318 await b.getByText(/查询失败/).waitFor()
 319 await b.getByRole('button', { name: '重新查询' }).click()
 320 await b.getByText(/mist.png.*v2/).waitFor()
 321 await b.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 322 assert.equal(await b.getByText(/已选 \d/).innerText(), '已选 1')
 324 test('an interrupted analysis status check resumes without submitting a new job', async (t) => {
 329 await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 330 await page.getByText('助手', { exact: true }).click()
 331 await page.getByLabel('提问').fill('描述')
 343 await page.getByText('确认发送').click()
 344 await page.getByText('核对任务').click()
 345 await page.getByText(/恢复成功/).waitFor()
 346 assert.equal(starts, 1)
 349 test('an enlarged list uses plugin-supplied row labels and uninstall preserves saved edits', async (t) => {
 354 const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
 355 await page.setViewportSize({ width: 640, height: 720 })
 357 document.documentElement.style.zoom = '125%'
 359 await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 360 await click('设置')
 361 await page.getByText('插件与固定操作').click()
 362 await click('启用参考插件')
 363 await click('使用清单视图')
 364 await click('返回画廊')
 365 await page.getByRole('list', { name: '清单视图' }).getByText('第 2 张', { exact: true }).waitFor()
 368 assert.ok(
 370 .getByRole('button', { name, exact: true })
 372 (el) => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight,
 376 assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
 377 await click('助手')
 378 await page.getByLabel('提问').fill('修改建议')
 379 await click('确认发送')
 380 await click('送到检查器')
 381 await page.getByLabel('保存字段').selectOption('revision')
 382 await click('确认保存')
 383 await page.getByText('已保存', { exact: true }).waitFor()
 384 await click('关闭')
 385 await click('返回搜索')
 386 await click('设置')
 387 await click('卸载')
 388 await page.getByText('已卸载参考插件').waitFor()
 389 await click('返回画廊')
 390 await click('重新查询')
 391 await page.getByRole('region', { name: '素材' }).getByText('修改建议 · 换成自然光').waitFor()
 392 assert.equal(await page.getByRole('button', { name: '预览所选' }).count(), 0)
 395 test('a late search cannot replace the item under a held pointer', async (t) => {
 400 const moon = page.getByRole('checkbox', { name: '勾选 moon.png' })
 413 const input = page.getByLabel('搜索素材')
 414 await button(page, '重新查询').click()
 418 await page.keyboard.press('Shift')
 420 await page.getByText(/保留当前顺序/).waitFor()
 422 assert.ok(await moon.isChecked())
 424 assert.equal(await moon.count(), 0)
 425 await input.press('Enter')
 426 await page.getByText(/1\/1 张/).waitFor()
 427 assert.ok(await page.getByText('已选 1').isVisible())
 431 const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
 434 await p.getByRole('checkbox', { name: '勾选 ' + name + '.png' }).check()
 435 await button(p, '助手').click()
 436 await p.getByLabel('提问').fill(question)
 437 await button(p, '确认发送').click()
 446 test('lost start response recovers the accepted analysis even after refresh', async (t) => {
 453 await p.getByText(/任务未确认/).waitFor()
 454 assert.ok(await button(p, '确认发送').isDisabled())
 456 await button(p, '核对任务').click()
 457 await p.getByText(/原任务 1/).waitFor()
 458 assert.equal(starts, 1)
 461 test('edited drafts belong to one asset and field across closing and reopening', async (t) => {
 466 await button(p, '送到检查器').click()
 467 await p.getByLabel('推演提示词').fill('手改')
 468 await p.getByLabel('保存字段').selectOption('revision')
 469 assert.equal(await p.getByLabel('修改建议').inputValue(), '原建议')
 470 await p.getByLabel('修改建议').fill('另一个草稿')
 471 await button(p, '关闭').click()
 472 await button(p, '送到检查器').click()
 473 await p.getByLabel('保存字段').selectOption('prompt')
 474 assert.equal(await p.getByLabel('推演提示词').inputValue(), '手改')
 475 await p.getByLabel('保存字段').selectOption('revision')
 476 assert.equal(await p.getByLabel('修改建议').inputValue(), '另一个草稿')
 479 test('conflict reopens the edited draft and requires explicit adoption of the reviewed version', async (t) => {
 485 await button(p, '送到检查器').click()
 486 await p.getByLabel('推演提示词').fill(p === a ? '他端稿' : '手改稿')
 490 await button(p, '确认保存').click()
 491 await p.getByText(p === a ? /^已保存$/ : /内容冲突.*他端稿/).waitFor()
 494 await button(b, '关闭').click()
 495 await button(b, '送到检查器').click()
 496 assert.equal(await b.getByLabel('推演提示词').inputValue(), '手改稿')
 497 assert.ok(await button(b, '确认保存').isDisabled())
 498 await button(b, '核对后采用当前版本为基准').click()
 499 await button(b, '确认保存').click()
 500 await b.getByText('已保存', { exact: true }).waitFor()
 502 await a.getByText(/mist.png.*v3/).waitFor()
 503 await a.getByText('手改稿', { exact: true }).waitFor()
 506 test('an older receipt cannot dismiss a more recent answer', async (t) => {
 511 await button(p, '送到检查器').click()
 513 await button(p, '确认保存').click()
 514 await p.getByText(/结果未知/).waitFor()
 516 await button(p, '关闭').click()
 517 await button(p, '返回搜索').click()
 518 await button(p, '取消勾选').click()
 519 await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
 520 await button(p, '助手').click()
 521 await button(p, '按当前勾选更新').click()
 522 await p.getByLabel('提问').fill('月光')
 523 await button(p, '确认发送').click()
 524 await button(p, '送到检查器').click()
 525 await button(p, '查回执').click()
 526 await p.getByText('已保存', { exact: true }).waitFor()
 527 await button(p, '关闭').click()
 528 await button(p, '送到检查器').click()
 529 assert.equal(await p.getByLabel('推演提示词').inputValue(), '月光')
 530 await p.getByText(/推演建议 → moon.png/).waitFor()
 532 test('model information failure leaves unrelated controls and search usable', async (t) => {
 539 await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
 540 await button(p, '设置').click()
 541 await button(p, '返回画廊').click()
 542 await button(p, '助手').click()
 543 assert.ok(await button(p, '确认发送').isDisabled())
 546 test('expired workbench can obtain a fresh grant and check the old commit without reviving selections', async (t) => {
 552 await button(p, '送到检查器').click()
 554 await button(p, '确认保存').click()
 555 await p.getByText(/结果未知/).waitFor()
 558 await button(p, '查回执').click()
 559 await button(p, '重新申请会话').click()
 560 await button(p, '查回执').click()
 561 await p.getByText('已保存', { exact: true }).waitFor()
 562 await button(p, '关闭').click()
 563 await p.getByText(/mist.png.*v2/).waitFor()
 564 assert.equal(await p.getByRole('checkbox', { checked: true }).count(), 0)
 567 test('external proposals require a trusted review and cannot survive revoked access', async (t) => {
 575 await button(p, '核对外部提案').click()
 576 const dialog = p.getByRole('dialog')
 577 await dialog.getByText('不可信文本', { exact: true }).waitFor()
 578 await dialog.getByText(/agent.*mist.png/).waitFor()
 579 assert.equal(c.receipt(id).state, 'pending')
 580 await button(p, '拒绝提案').click()
 581 await dialog.getByText('已拒绝', { exact: true }).waitFor()
 582 assert.equal(c.receipt(id).state, 'rejected')
 583 await button(p, '关闭').click()
 585 await button(p, '核对外部提案').click()
 586 await dialog.getByText('已撤权', { exact: true }).waitFor()
 588 await button(p, '批准提案').click()
 589 await dialog.getByText(/失效/).waitFor()
 591 await peer.getByText(/mist.png.*v1/).waitFor()
 594 test('plugin panel rereads a missed selection and loses its window and references on library switch', async (t) => {
 599 const click = (name: string) => button(p, name).click()
 600 await p.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 601 await click('设置')
 602 await p.getByText('插件与固定操作').click()
 603 await click('启用参考插件')
 604 await click('返回画廊')
 605 await click('预览所选')
 606 await button(p, '重新读取选区').click()
 607 await p.getByRole('dialog').getByRole('img', { name: 'mist.png' }).waitFor()
 608 await click('关闭预览')
 610 await click('独立预览')
 615 await p.getByText(/0\/0 张/).waitFor()
 616 assert.equal(await p.getByRole('checkbox').count(), 0)
 617 assert.equal(await button(p, '独立预览').count(), 0)
 620 test('pending review retired at expiry frees the inbox without dropping its draft', async (t) => {
 626 await button(p, '送到检查器').click()
 627 await p.getByLabel('推演提示词').fill('过期手稿')
 629 await button(p, '确认保存').click()
 630 await p.getByText(/结果未知/).waitFor()
 633 await button(p, '查回执').click()
 634 await button(p, '重新申请会话').click()
 635 await button(p, '查回执').click()
 636 await p.getByText(/过期未保存/).waitFor()
 637 await button(p, '关闭').click()
 639 await button(p, '送到检查器').click()
 640 assert.equal(await p.getByLabel('推演提示词').inputValue(), '过期手稿')
 641 await button(p, '沿用本端草稿核对新建议').click()
 642 await button(p, '确认保存').click()
 643 await p.getByText('已保存', { exact: true }).waitFor()
 646 test('a lost external approval response is verifiable after a refresh', async (t) => {
 654 await button(p, '核对外部提案').click()
 655 await button(p, '批准提案').click()
 656 await p.getByText(/结果未知/).waitFor()
 658 await button(p, '核对外部提案').click()
 660 .getByRole('dialog')
 661 .getByText(new RegExp('external-agent.*已保存.*' + id))
 663 assert.equal(c.receipt(id).state, 'committed')
 664 await p.getByText(/mist.png.*v2/).waitFor()
 667 test('a delayed request from the expired transport cannot use the replacement grant', async (t) => {
 673 await p.getByText(/6\/6 张/).waitFor()
 684 await button(p, '重新查询').click()
 685 await button(p, '重新申请会话').click()
 686 await p.getByText(/6\/6 张/).waitFor()
 691 assert.equal((await replay.json()).value === undefined, true)
 694 test('a click completed during a refresh keeps the original result until an explicit retry', async (t) => {
 699 const box = p.getByRole('checkbox', { name: '勾选 mist.png' })
 709 await button(p, '重新查询').click()
 713 await p.getByText(/保留当前顺序/).waitFor()
 714 assert.ok(await box.isChecked())
 715 await button(p, '重新查询').click()
 716 await p.getByText(/6\/6 张/).waitFor()
 717 assert.ok(await box.isChecked())
 720 test('an interrupted proposal recovers its own number before approval', async (t) => {
 725 await button(p, '送到检查器').click()
 727 await button(p, '确认保存').click()
 728 await p.getByText(/结果未知/).waitFor()
 730 await button(p, '查回执').click()
 731 await p.getByText(/等待确认/).waitFor()
 732 await button(p, '确认保存').click()
 733 await p.getByText('已保存', { exact: true }).waitFor()
 735 await p.getByText(/mist.png.*v2/).waitFor()
 736 await p.getByText('提示词来源', { exact: true }).click()
 737 await p.getByText(/测试替身.*mist.png.*v1.*人工确认/).waitFor()
 740 test('plugin command is shared with shortcuts and rereading a changed selection expires its preview', async (t) => {
 745 await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
 746 await p.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 747 await button(p, '设置').click()
 748 await p.getByText('插件与固定操作').click()
 749 await button(p, '启用参考插件').click()
 750 await button(p, '返回画廊').click()
 751 await button(p, '预览所选').waitFor()
 753 await p.keyboard.press('Alt+p')
 754 await p.getByText(/连接或任务不可用/).waitFor()
 755 assert.equal(await p.getByRole('checkbox', { checked: true }).count(), 2)
 757 await p.keyboard.press('Alt+p')
 758 await button(p, '重新读取选区').waitFor()
 761 await button(p, '重新读取选区').click()
 762 await p.getByText('已选 1', { exact: true }).waitFor()
 763 await p.getByRole('dialog').getByRole('img', { name: 'moon.png' }).waitFor()
 764 assert.equal(await p.getByRole('checkbox', { checked: true }).count(), 1)
 773 await button(p, '重新读取选区').click()
 775 await button(p, '关闭预览').click()
 780 assert.equal(await p.getByRole('dialog').count(), 0)
 783 test('a closed inbox cannot replace a newer review when its read completes late', async (t) => {
 793 await p.getByText(/6\/6 张/).waitFor()
 804 await button(p, '核对外部提案').click()
 806 await button(p, '关闭').click()
 808 await button(p, '核对外部提案').click()
 809 await p.getByText('第二份').waitFor()
 814 .getByRole('dialog')
 816 assert.equal(await button(p, '批准提案').count(), 2)
 819 test('closing twice shares cleanup until an aborted inference has released its resources', async () => {
 830 await button(lab.pages[1], '取消任务').waitFor()
 834 assert.equal(first, second)
 843 test('a changed card selected during refresh cannot survive as a second version', async (t) => {
 848 const mist = p.getByRole('checkbox', { name: '勾选 mist.png' })
 860 await button(p, '重新查询').click()
 864 await p.getByText(/已取消换版素材勾选/).waitFor()
 865 assert.ok(await mist.isDisabled())
 866 assert.equal(await button(p, '取消勾选').count(), 0)
 867 await button(p, '重新查询').click()
 868 await p.getByText(/mist.png.*v2/).waitFor()
 870 await p.getByText('已选 1', { exact: true }).waitFor()
 873 test('an undelivered proposal unlocks its draft after checking even after reload', async (t) => {
 878 await button(p, '送到检查器').click()
 880 await button(p, '确认保存').click()
 881 await p.getByText(/结果未知/).waitFor()
 884 await button(p, '查回执').click()
 885 await p.getByText(/未查到提案/).waitFor()
 886 assert.ok(await p.getByLabel('推演提示词').isEditable())
 887 await p.getByLabel('推演提示词').fill('   ')
 888 await button(p, '确认保存').click()
 889 await p.getByText(/正文不能全为空白/).waitFor()
 890 await p.getByLabel('推演提示词').fill('重新核对')
 891 await button(p, '确认保存').click()
 892 await p.getByText('已保存', { exact: true }).waitFor()
 894 await p.getByText('提示词来源', { exact: true }).click()
 895 await p.getByText(/内容有修改.*人工确认/).waitFor()
 898 test('renewal after undelivered creation preserves text but requires a fresh analysis', async (t) => {
 905 await button(p, '送到检查器').click()
 906 await p.getByLabel('推演提示词').fill('保留文本')
 908 await button(p, '确认保存').click()
 909 await p.getByText(/结果未知/).waitFor()
 912 await button(p, '查回执').click()
 913 await button(p, '重新申请会话').click()
 914 await button(p, '查回执').click()
 915 await p.getByText(/未查到提案/).waitFor()
 916 assert.ok(await button(p, '确认保存').isDisabled())
 917 assert.ok(await p.getByLabel('推演提示词').isEditable())
 918 await p.getByLabel('推演提示词').fill('续期后改稿')
 919 await button(p, '关闭').click()
 921 await button(p, '送到检查器').click()
 922 assert.equal(await p.getByLabel('推演提示词').inputValue(), '续期后改稿')
 923 await button(p, '沿用本端草稿核对新建议').click()
 924 await button(p, '确认保存').click()
 925 await p.getByText('已保存', { exact: true }).waitFor()
 928 test('search invalidating a selection during plugin reread cannot leave a busy dialog', async (t) => {
 933 const click = (name: string) => button(p, name).click()
 934 await p.getByRole('checkbox', { name: '勾选 mist.png' }).check()
 935 await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
 936 await click('设置')
 937 await p.getByText('插件与固定操作').click()
 938 await click('启用参考插件')
 939 await click('返回画廊')
 940 await button(p, '预览所选').waitFor()
 959 await click('重新查询')
 961 await click('预览所选')
 962 await button(p, '重新读取选区').waitFor()
 966 await click('重新读取选区')
 969 await p.getByText('已选 1', { exact: true }).waitFor()
 971 await p.getByRole('dialog').getByRole('img', { name: 'moon.png' }).waitFor()
 972 await click('关闭预览')
```

## 5 · 基线全部项目文件

排除本次新建的交接副本。文本为逻辑行数，PNG 列字节。未跟踪的本机 node_modules 单列于文末。

|文件|行数或字节|
|---|---:|
|PROTOCOL.md|13|
|README.md|71|
|REPORT.md|97|
|REVIEW.md|151|
|agent-client.ts|9|
|agent.ts|56|
|assistant.js|145|
|commands.js|68|
|compare-access.ts|81|
|compare-hosts.ts|89|
|connectors.ts|327|
|corpus.ts|58|
|edit.py|20|
|electron.cjs|21|
|extension/capture.js|136|
|extension/manifest.json|6|
|harness.ts|46|
|host.test.ts|360|
|host.ts|468|
|inbox.js|59|
|index.html|124|
|inspector.js|218|
|integrations.test.ts|79|
|launch.ts|257|
|local.ts|95|
|mcp.ts|77|
|metrics.ts|26|
|package-lock.json|1735|
|package.json|18|
|performance.ts|82|
|plugin-host.js|216|
|plugin.js|44|
|quality.ts|77|
|ranking.ts|76|
|real.ts|69|
|results/access.json|46|
|results/baseline.json|162|
|results/blender.json|1|
|results/cancel.json|1|
|results/candidate.sha256|42|
|results/comparison.json|50|
|results/dark-narrow.png|42040 B|
|results/extension.json|1|
|results/harness.json|20|
|results/interrupt.json|1|
|results/local-before.png|128055 B|
|results/local-readback.png|103630 B|
|results/local-review.png|156606 B|
|results/paired-10k.json|173|
|results/performance.json|277|
|results/quality.json|496|
|results/real.json|9|
|results/recheck.json|92|
|results/same-library.json|173|
|results/sample.json|1|
|results/zoom-list.png|61398 B|
|review-driver.ts|13|
|run-sample.sh|6|
|same-library.ts|216|
|sample.mjs|48|
|sdk.ts|91|
|session.js|98|
|stdio.ts|28|
|style.css|301|
|tsconfig.json|13|
|ui.js|198|
|workbench.test.ts|977|

## 6 · 静态界面全文（原样）

### index.html

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>画廊 · DAM 实验室</title>
    <link rel="stylesheet" href="style.css" />
    <script type="module" src="ui.js"></script>
  </head>
  <body>
    <div id="workspace">
      <nav aria-label="工作台">
        <button id="toggle" aria-expanded="false">导航</button>
        <div id="folders" hidden>
          <b>资料库</b>
          <p>合成海报</p>
          <button id="reset">全部素材</button><div id="menu"></div>
        </div>
        <div id="pins"></div>
        <button id="settings">设置</button>
      </nav>
      <main>
        <header>
          <strong>画廊</strong><span id="count"></span><button id="clear" hidden>取消勾选</button
          ><button id="contribution" hidden>预览所选</button><button id="separate" hidden>独立预览</button
          ><button id="inbox">核对外部提案</button><span class="muted">实验库</span>
        </header>
        <section id="grid" aria-label="素材"></section>
        <div id="dock">
          <div id="filters">
            <select aria-label="文件夹" id="folder">
              <option value="">所有文件夹</option>
              <option>夜色</option>
              <option>微光</option>
              <option>收录</option>
            </select>
            <select id="mode" aria-label="检索对照">
              <option value="guided">本机混合</option>
              <option value="text">仅文字</option>
              <option value="rrf">RRF</option>
            </select>
            <span id="coverage" role="status"></span><button id="refresh">重新查询</button>
          </div>
          <section id="assistant" hidden>
            <div class="row">
              <b>本机助手</b><button id="update">按当前勾选更新</button><button id="back">返回搜索</button>
            </div>
            <ol aria-label="本次附件" id="attachments"></ol>
            <small id="model"></small>
            <div id="job" role="status"></div>
            <button id="review" hidden>送到检查器</button>
          </section>
          <div class="row">
            <input aria-label="搜索素材" placeholder="描述画面或输入文件名" id="query" maxlength="500" />
            <button id="search">搜索</button><button id="ask">助手</button>
            <input
              hidden
              id="question"
              aria-label="提问"
              maxlength="500"
              placeholder="一起看这几张图 · 回车只编辑"
            />
            <button hidden id="send" class="primary">确认发送</button
            ><button id="resume" hidden>核对任务</button><button id="cancel" hidden>取消任务</button>
          </div>
          <div role="alert" id="error"></div>
        </div>
      </main>
    </div>
    <button id="renew" hidden>重新申请会话</button>
    <dialog id="inspector">
      <h2>检查器</h2>
      <select aria-label="保存字段" id="field">
        <option value="prompt">推演提示词</option>
        <option value="revision">修改建议</option>
      </select>
      <p id="target"></p>
      <details>
        <summary>助手原建议</summary>
        <p id="suggestion"></p>
      </details>
      <button id="retryVersion" hidden>重试读取当前版本</button><button id="rebase" hidden>核对后采用当前版本为基准</button
      ><button id="bind" hidden>沿用本端草稿核对新建议</button>
      <textarea rows="5" aria-label="推演提示词" id="draft" maxlength="4096"></textarea>
      <p id="receipt" role="status"></p>
      <button id="save" class="primary">确认保存</button><button id="lookup" hidden>查回执</button
      ><button id="dismiss">关闭</button>
    </dialog>
    <dialog id="external" aria-label="外部提案">
      <h2>外部提案</h2>
      <div id="offers"></div>
      <button id="exitOffers">关闭</button>
    </dialog>
    <dialog id="preview"></dialog>
    <section id="preferences" hidden>
      <button id="return">返回画廊</button>
      <h1>设置</h1>
      <p>实验环境 · 不更改正式工作台配置</p>
      <details open>
        <summary>模型与索引</summary>
        <p id="models"></p>
      </details>
      <details>
        <summary>存储与连接</summary>
        <p>临时资料库 · 仅限本机 · 关闭实验后清除</p>
      </details>
      <details>
        <summary>插件与固定操作</summary>
        <div id="commands"></div>
        <button id="enable">启用参考插件</button>
        <div id="controls" hidden>
          <button id="choose">使用清单视图</button><button id="builtin">内置画廊</button
          ><button id="disable">停用</button><button id="uninstall">卸载</button
          ><button id="crash">模拟崩溃</button>
        </div>
        <p id="pluginStatus" role="status"></p>
      </details>
      <details>
        <summary>诊断</summary>
        <p>实验协议 0.2 · 未启用云端</p>
      </details>
    </section>
  </body>
</html>
```

### style.css

```css
:root {
  color-scheme: light dark;
  --paper: #f5f5f7;
  --glass: #ffffffdc;
  --ink: #1d1d1f;
  --soft: #65656b;
  --active: #0063c5;
  --line: #80808036;
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #161618;
    --glass: #29292dee;
    --ink: #f5f5f7;
    --soft: #bbbcc5;
    --active: #277bcd;
  }
}
* {
  box-sizing: border-box;
}
[hidden] {
  display: none !important;
}
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font: 14px/1.5 system-ui;
}
button,
select,
input,
textarea {
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 12px;
  padding: 8px;
  cursor: pointer;
}
button:hover,
select,
button[aria-expanded='true'] {
  background: var(--line);
}
:focus-visible {
  outline: 3px solid #4287de;
  outline-offset: 1px;
}
button:disabled {
  opacity: 0.52;
  cursor: default;
}
input:not([type='checkbox']),
textarea {
  border-color: var(--line);
  flex: 1;
  min-width: 60px;
  cursor: text;
}
input[type='checkbox'] {
  width: 21px;
  height: 21px;
  accent-color: var(--soft);
}
button.primary,
#ask {
  background: var(--active);
  color: white;
  padding-inline: 16px;
}
#workspace {
  display: flex;
  position: fixed;
  inset: 0;
}
nav {
  padding: 15px 6px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-right: 1px solid var(--line);
}
#pins {
  margin-top: auto;
  display: grid;
}
main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  position: relative;
}
header,
.row,
#filters,
li {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  padding: 12px 20px;
  min-height: 60px;
}
strong {
  font-size: 21px;
}
.muted {
  margin-left: auto;
}
.muted,
small,
#coverage,
#model,
figcaption {
  color: var(--soft);
}
#grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(232px, 100%), 1fr));
  gap: 20px;
  padding: 8px 22px 32px;
  overflow: auto;
  align-content: start;
  flex: 1;
}
figure {
  margin: 0;
  min-width: 0;
  position: relative;
}
figure img {
  width: 100%;
  display: block;
  border-radius: 16px;
  aspect-ratio: 4/5;
  object-fit: contain;
  background: var(--line);
}
#query:focus-visible {
  outline: none;
  border-color: var(--soft);
}

figure input {
  position: absolute;
  top: 8px;
  left: 8px;
}
figcaption {
  padding: 6px 3px;
  overflow-wrap: anywhere;
  font-size: 13px;
}
figcaption b {
  display: block;
  color: var(--ink);
  font-size: 14px;
}
#dock {
  border: 1px solid var(--line);
  box-shadow: 0 8px 32px #0001;
  background: var(--glass);
  backdrop-filter: blur(20px);
  border-radius: 24px;
  padding: 10px;
  margin: 8px auto 18px;
  width: min(730px, 96%);
  max-height: 60%;
  overflow: auto;
}
#filters {
  flex-wrap: wrap;
  font-size: 13px;
  margin-bottom: 8px;
}
#coverage {
  flex: 1;
}
#assistant {
  padding: 4px 6px 10px;
}
#back {
  margin-left: auto;
}
#attachments {
  display: flex;
  gap: 12px;
  padding: 0;
  overflow-x: auto;
}
li {
  flex-shrink: 0;
}
li img {
  width: 42px;
  border-radius: 6px;
}
#job {
  max-height: 120px;
  overflow: auto;
  white-space: pre-wrap;
}
#error {
  color: light-dark(#ad3300, #ffab87);
}
dialog,
#preferences {
  border-radius: 22px;
  padding: 24px;
  width: min(94%, 650px);
  border: 1px solid var(--line);
  color: inherit;
  background: var(--paper);
}
dialog::backdrop {
  background: #0005;
}
textarea {
  width: 100%;
}
#preferences {
  margin: auto;
  border: none;
}
details {
  padding: 18px 0;
  border-bottom: 1px solid var(--line);
}
summary {
  cursor: pointer;
  font-size: 17px;
  font-weight: 550;
}
@media (max-width: 620px) {
  nav {
    padding: 8px 0;
  }
  #grid {
    padding: 6px 11px;
    gap: 12px;
    grid-template-columns: repeat(auto-fill, minmax(min(136px, 100%), 1fr));
  }
  .row {
    flex-wrap: wrap;
  }
  #coverage {
    min-width: 90px;
  }
  #dock {
    margin-bottom: 6px;
  }
  button,
  select {
    padding: 6px;
  }
  #folders {
    position: absolute;
    z-index: 1;
    left: 48px;
    padding: 10px;
    background: var(--glass);
  }
}
#grid.list {
  grid-template-columns: 1fr;
}
.list figure {
  display: flex;
  align-items: center;
  gap: 24px;
}
.list figure img {
  width: var(--thumbnail, 110px);
}
#preview img {
  display: block;
  max-width: 100%;
  max-height: 65vh;
  margin: auto;
}
#offers img {
  display: block;
  max-height: 24vh;
  max-width: 100%;
  margin: 12px auto;
}
#offers article {
  border-block-start: 1px solid var(--line);
  padding: 14px 0;
}
dialog {
  overflow-wrap: anywhere;
}
header {
  flex-wrap: wrap;
}
```

## 7 · 实现与报告摘录（左列为基线行号）

### local.ts

```text
   1 import { join, resolve } from 'node:path'
   2 import { homedir, tmpdir } from 'node:os'
   3 import { mkdtemp, rm, copyFile } from 'node:fs/promises'
   4 import sharp from 'sharp'
   5 import type { Infer } from './host.ts'
   6 import { localSplash } from '../../src/main/assistant/splash-runtime'
   7 import { capability } from '../../src/main/assistant/assistant-model'
   8 import { createLocalAiDeviceSampler } from '../../src/main/local-ai-resources/device-sampler'
   9 import { createVisualAdmission } from '../../src/main/visual-ai/visual-admission'
  10 import { packages, prepareFiles } from '../../scripts/test-support/retrieval-packages'
  11 import { runEncoder, type ProbeRequest } from '../../scripts/test-support/encoder-process'
  12 import { cosine } from '../../src/main/retrieval-workspace/ranking'
  13 const profile = join(homedir(), 'Library/Application Support/DAM-Mac')
  14 const root = join(homedir(), 'Models/DAM')
  15 const jpeg = (png: string) =>
  16   sharp(Buffer.from(png, 'base64')).resize({ width: 640, withoutEnlargement: true }).jpeg().toBuffer()
  17 const sampler = createLocalAiDeviceSampler()
  18 const admission = createVisualAdmission({ memory: sampler.memory, devices: sampler.read })
  19 export async function gemma(images: string[], queries: string[], signal = AbortSignal.timeout(240000)) {
  20   const home = await mkdtemp(join(tmpdir(), 'dam-gemma-'))
  21   try {
  22     const directory = join(home, 'model'),
  23       spec = packages.gemma
  24     await prepareFiles(spec.files, join(root, 'google/embeddinggemma-2'), directory, signal)
  25     const python = join(root, 'engines/gemma2/bin/python')
  26     const requests: ProbeRequest[] = []
  27     const photos = await Promise.all(images.map(async (png) => (await jpeg(png)).toString('base64')))
  28     for (let i = 0; i < photos.length; i += 4)
  29       requests.push({ kind: 'images', images: photos.slice(i, i + 4) })
  30     for (let i = 0; i < queries.length; i += 4)
  31       requests.push({ kind: 'texts', texts: queries.slice(i, i + 4) })
  32     await sampler.refresh()
  33     const { responses, ...metrics } = await runEncoder(
  34       { home, directory, python, signal, runner: resolve('../..', spec.runner), admission },
  35       requests,
  36     )
  37     const vectors = responses.flat()
  38     return {
  39       model: spec.repository,
  40       revision: spec.revision,
  41       metrics,
  42       scores: vectors
  43         .slice(images.length)
  44         .map((q) => vectors.slice(0, images.length).map((v) => cosine(q, v))),
  45     }
  46   } finally {
  47     await rm(home, { recursive: true, force: true })
  48   }
  49 }
  50 function qualifiedRuntime(directory: string) {
  51   const runtime = localSplash(directory)
  52   return runtime &&
  53     capability(process.platform, runtime).ready &&
  54     runtime.repository.includes('Qwen4-35B-A3B')
  55     ? runtime
  56     : undefined
  57 }
  58 export function assistantLimit(directory = profile) {
  59   return Math.min(2, qualifiedRuntime(directory)?.maxImages ?? 0)
  60 }
  61 export const infer: Infer = async (images, question, stop) => {
  62   const home = await mkdtemp(join(tmpdir(), 'dam-vision-'))
  63   const signal = AbortSignal.any([stop, AbortSignal.timeout(300000)])
  64   try {
  65     for (const file of ['splash-vision-v1.json', 'splash-preparation-v1.json']) {
  66       try {
  67         await copyFile(join(profile, file), join(home, file))
  68       } catch (e) {
  69         if (file.startsWith('splash-vision')) throw e
  70       }
  71     }
  72     const runtime = qualifiedRuntime(home)
  73     if (!runtime || images.length > runtime.maxImages) throw Error('NO_MODEL')
  74     const bytes = await Promise.all(images.map((a) => jpeg(a.png)))
  75     await sampler.refresh()
  76     const permit = admission.reserveModel('assistant', runtime.cost, signal)
  77     let output = ''
  78     await runtime.run(
  79       { question, images: bytes },
  80       {
  81         signal,
  82         closed: () => permit.release(),
  83         loaded: () => permit.setPhase('executing'),
  84         delta: async (text) => {
  85           signal.throwIfAborted()
  86           output += text
  87         },
  88       },
  89     )
  90     if (!output.trim()) throw Error('EMPTY')
  91     return output
  92   } finally {
  93     await rm(home, { recursive: true, force: true })
  94   }
  95 }
```

### launch.ts

```text
  25   const local = opts.local ? await import('./local.ts') : null
  26   const examples = local ? await corpus() : []
  27   const stop = new AbortController()
  28   const host = await Host.open({
  29     clock: opts.clock,
  30     size: opts.size,
  31     dir: opts.dir ?? home,
  32     model: local ? 'Qwen4-35B-A3B · Splash' : undefined,
  33     infer: local?.infer ?? opts.infer,
  34     similarity: local
  35       ? async (query) => {
  36           const { scores } = await local.gemma(
  37             examples.map((a) => a.png),
  38             [query],
  39             stop.signal,
  40           )
  41           return new Map(examples.map((a, i) => [a.id, scores[0][i]]))
  42         }
  43       : undefined,
  44   })
  45   function session(name: string) {
  46     const client = host.connect(name, ['search', 'preview', 'analyze', 'propose', 'receipt', 'details'])
  47     const actions = {
  48       async search(query: string, folder: string, mode: 'text' | 'rrf' | 'guided', selection: string[]) {
  49         const page = await client.search({ query, folder, mode })
  50         const stale = []
  51         for (const ref of selection) {
  52           try {
  53             await client.preview(ref)
  54           } catch (e) {
  55             if (!(e instanceof Error) || e.message !== 'STALE') throw e
  56             stale.push(ref)
  57           }
  58         }
  59         return {
  60           stale,
  61           ...page,
  62           items: await Promise.all(
  63             page.items.map(async (a) => ({ ...a, png: (await client.preview(a.ref)).png })),
  64           ),
  65         }
  66       },
  67       model: () => {
  68         if (!client.discover().length) throw Error('EXPIRED')
  69         const limit = local ? local.assistantLimit() : opts.infer ? 2 : 0
  70         return { limit, name: !limit ? '未配置本机助手' : local ? 'Qwen4-35B-A3B · Splash' : '测试替身' }
  71       },
  72       inbox: () => {
  73         if (!client.discover().includes('details')) throw Error('EXPIRED')
  74         return { items: host.inbox(), history: host.externalHistory() }
  75       },
  76       decide: (id: string, accept: boolean) => {
  77         if (!client.discover().includes('details')) throw Error('EXPIRED')
  78         if (!host.inbox().some((item) => item.id === id)) throw Error('STALE')
  79         return host.review(id, accept)
  80       },
  81       preview: client.preview,
  82       latest: client.latest,
  83       start: client.start,
  84       status: client.status,
  85       cancel: client.cancel,
  86       propose: (refs: string[], draft: string, field: 'prompt' | 'revision', id: string, analysis: string) =>
  87         client.propose(refs[0], draft, refs[1], field, id, analysis),
  88       receipt: client.receipt,
  89       review: (id: string, accept: boolean) => {
  90         if (client.receipt(id).state === 'unknown') throw Error('DENIED')
  91         return host.review(id, accept)
  92       },
  93     }
  94     if (opts.readOnlySearch)
  95       return {
  96         name,
  97         actions: new Map<string, Function>([
  98           ['search', opts.readOnlySearch],
  99           ['model', actions.model],
 100         ]),
 101       }
 102     return { name, actions: new Map<string, Function>(Object.entries(actions)) }
 103   }
 104   const sessions = new Map([createSession('desktop'), createSession('web')])
```

### ranking.ts

```text
   1 import { projectAssetDiscovery } from '../../src/shared/workflows/asset-discovery.workflow'
   2 import { reciprocalRank, insertCandidate } from '../../src/main/retrieval-workspace/ranking'
   3 import type { Asset } from './corpus.ts'
   4 import type { Query } from './sdk.ts'
   5 export type Similarity = (query: string) => Promise<Map<string, number>>
   6 export async function rank(
   7   assets: Asset[],
   8   { query, folder, mode = 'guided', color }: Query,
   9   similarity?: Similarity,
  10 ) {
  11   const q = query.trim().toLowerCase()
  12   const rows = assets.filter((a) => (!folder || a.folder === folder) && (!color || a.color === color))
  13   let degraded = false
  14   const scores =
  15     q && similarity && mode !== 'text'
  16       ? await similarity(query).catch(() => {
  17           degraded = true
  18           return new Map<string, number>()
  19         })
  20       : new Map<string, number>()
  21   const candidates: { id: string; similarity: number }[] = []
  22   let coverage = 0
  23   for (const a of rows) {
  24     const value = scores.get(a.id)
  25     if (value === undefined || !Number.isFinite(value)) continue
  26     coverage++
  27     if (mode === 'rrf' || value >= 0.2) insertCandidate(candidates, { id: a.id, similarity: value })
  28   }
  29   const semantic = new Map(candidates.map((a, i) => [a.id, { rank: i + 1, value: a.similarity }]))
  30   const fields = rows.map((a) => ({
  31     id: a.id,
  32     fileName: a.name,
  33     tags: [a.tag],
  34     aiCaption: a.description,
  35     aiOcrText: a.ocr,
  36     aiPrompt: a.prompt,
  37   }))
  38   const { matches: hits } = projectAssetDiscovery({ assets: fields, query, tagScope: 'confirmed-only' })
  39   const labels: Record<string, string> = {
  40     filename: '文件名',
  41     tag: '已确认标签',
  42     ocr: 'OCR',
  43     description: '描述',
  44     prompt: '已保存提示词',
  45   }
  46   const lexical = new Map(
  47     hits.map(({ asset, explanation }, i) => [
  48       asset.id,
  49       {
  50         rank: i + 1,
  51         text: explanation?.evidence.map((e) => labels[e.kind] ?? e.label).join(' · ') ?? '全部',
  52       },
  53     ]),
  54   )
  55   const matches = []
  56   for (const a of rows) {
  57     const hit = lexical.get(a.id)
  58     const text = hit?.text
  59     const vector = semantic.get(a.id)
  60     if (!text && !vector) continue
  61     const reason = [text, vector && 'EmbeddingGemma 2 ' + vector.value.toFixed(3), color && '主色 ' + color]
  62       .filter(Boolean)
  63       .join(' · ')
  64     const exact = mode === 'guided' && [a.name, a.tag].some((v) => v.toLowerCase() === q)
  65     const score =
  66       (exact ? 1 : 0) + (hit ? reciprocalRank(hit.rank) : 0) + (vector ? reciprocalRank(vector.rank) : 0)
  67     matches.push({ a, reason, score })
  68   }
  69   return {
  70     degraded,
  71     coverage,
  72     scope: rows.length,
  73     total: matches.length,
  74     matches: matches.sort((a, b) => b.score - a.score).slice(0, 100),
  75   }
  76 }
```

### host.ts

```text
  68   async close() {
  69     for (const g of this.grants) g.stop()
  70     this.pending.clear()
  71     this.expired.clear()
  72     await Promise.allSettled(this.inFlight)
  73   }
  74   canRenew(caller: string) {
  75     return [...this.grants].some((g) => g.caller === caller && g.expired())
  76   }
  77   revoke(caller: string) {
  78     for (const g of this.grants) if (g.caller === caller) g.stop()
  79   }
  80   private libraryListeners = new Set<() => void>()
  81   onSwitch(listener: () => void) {
  82     this.libraryListeners.add(listener)
  83     return () => this.libraryListeners.delete(listener)
  84   }
  85   switchToEmptyLibrary() {
  86     this.close()
  87     this.options = { ...this.options, dir: undefined }
  88     this.library = { assets: [], receipts: {} }
  89     for (const listener of this.libraryListeners) listener()
  90   }
 124   review(id: string, accept: boolean): Receipt {
 125     if (typeof accept !== 'boolean') throw Error('INVALID')
 126     const done = this.library.receipts[id]
 127     if (done?.result) return { ...done.result }
 128     const p = this.pending.get(id)
 129     if (!p?.active()) throw Error('EXPIRED')
 130     const { assets, receipts } = this.library
 131     const current = assets.find((a) => a.id === p.base.id)
 132     if (!current && !p.addition) throw Error('STALE')
 133     const field = p.field ?? 'prompt'
 134     const result: Receipt = !accept
 135       ? { state: 'rejected' }
 136       : p.companion && !assets.includes(p.companion)
 137         ? { state: 'conflict', staleAttachment: true, draft: p.prompt }
 138         : current && current !== p.base
 139           ? { state: 'conflict', current: current[field] ?? '', draft: p.prompt }
 140           : { state: 'committed' }
 141     const next = {
 142       assets:
 143         result.state === 'committed'
 144           ? p.addition
 145             ? [...assets, p.addition]
 146             : assets.map((a) =>
 147                 a === current
 148                   ? {
 149                       ...a,
 150                       [field]: p.prompt,
 151                       origins: { ...a.origins, [field]: p.origin },
 152                       version: a.version + 1,
 153                     }
 154                   : a,
 155               )
 156           : assets,
 157       receipts: {
 158         ...receipts,
 159         [id]: { caller: p.caller, target: p.base.name + ' · v' + p.base.version, result },
 160       },
 161     }
 162     if (this.options.dir) {
 163       const file = join(this.options.dir, 'gallery.json')
 164       writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600, flush: true })
 165       renameSync(file + '.tmp', file)
 166     }
 167     this.library = next
 168     this.pending.delete(id)
 169     return { ...result }
 190       caller,
 191       expired: () => clock() >= expires,
 192       stop: () => {
 193         this.grants.delete(grant)
 194         for (const [id, proposal] of this.pending) {
 195           if (proposal.active !== active) continue
 196           if (grant.expired()) this.expired.set(id, caller)
 197           this.pending.delete(id)
 198         }
 199         refs.clear()
 200         temps.clear()
 201         handles.clear()
 202         for (const job of jobs.values()) job.controller.abort()
 203         jobs.clear()
 204         retired.clear()
 205         submissions.clear()
 206       },
 207     }
 208     this.grants.add(grant)
 209     const active = () => this.grants.has(grant) && clock() < expires
 210     const check = (right: Right) => {
 211       if (!active()) throw Error('EXPIRED')
 212       if (!allowed.has(right)) throw Error('DENIED')
 213     }
 214     function checkSubmission(id: string, request: string) {
 215       if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('INVALID')
 216       if (submissions.get(id) === null) throw Error('STALE')
 217       if (submissions.get(id) === request) return 'repeat'
 218       if (host.pending.has(id) || host.library.receipts[id] || host.expired.has(id) || submissions.has(id))
 278         if (t?.proposal && host.library.receipts[t.proposal]) throw Error('STALE')
 279         if (t?.proposal) host.pending.delete(t.proposal)
 280         temps.delete(ref)
 281       },
 282       offer(ref, requestId) {
 283         check('stage')
 284         const temp = temps.get(ref)
 285         if (!temp) throw Error('STALE')
 286         const id = requestId ?? temp.proposal ?? randomUUID()
 287         const request = JSON.stringify(['capture', ref])
 288         if (checkSubmission(id, request) === 'repeat') return id
 289         if (temp.proposal) throw Error('INVALID')
 290         submissions.set(id, request)
 291         host.pending.set(id, {
 292           caller,
 293           base: temp.parent ?? temp.asset,
 294           addition: temp.asset,
 295           prompt: '',
 296           active,
 297         })
 298         temp.proposal = id
 299         return id
 300       },
 301       start(input, question, consent, requestId) {
 302         check('analyze')
 303         if (consent !== true) throw Error('CONSENT')
 304         if (
 305           !Array.isArray(input) ||
 306           !input.length ||
 307           input.length > 2 ||
 308           typeof question !== 'string' ||
 309           !question.trim() ||
 310           question.length > 500
 311         )
 312           throw Error('INVALID')
 313         const infer = host.options.infer
 314         if (!infer) throw Error('NO_MODEL')
 315         const id = requestId ?? randomUUID()
 316         if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('INVALID')
 317         if (retired.has(id)) throw Error('STALE')
 318         const request = JSON.stringify([input, question])
 319         const prior = jobs.get(id)
 320         if (prior) {
 321           if (prior.request !== request) throw Error('INVALID')
 322           return id
 323         }
 324         const images = input.map((ref) => temps.get(ref)?.asset ?? resolve(ref))
 325         const controller = new AbortController()
 326         const job: Analysis = {
 327           question,
 328           inputs: images.map(({ id, version, name }) => ({ id, version, name })),
 329           request,
 330           controller,
 331           result: { state: 'running' },
 332         }
 333         jobs.set(id, job)
 334         host
 335           .track(
 336             infer(
 337               images.map(({ name, png }) => ({ name, png })),
 338               question,
 339               controller.signal,
 340             ),
 341           )
 342           .then(
 343             (output) => {
 344               if (!controller.signal.aborted && active())
 345                 job.result = images.every(
 346                   (a) => host.library.assets.includes(a) || [...temps.values()].some((t) => t.asset === a),
 347                 )
 348                   ? { state: 'done', output }
 349                   : { state: 'failed' }
 350             },
 351             () => {
 352               if (!controller.signal.aborted) job.result = { state: 'failed' }
 353             },
 354           )
 355         return id
 356       },
 357       status(id) {
 358         check('analyze')
 359         const job = jobs.get(id)
 360         if (!job) {
 361           retired.add(id)
 362           throw Error('STALE')
 363         }
 364         return { ...job.result }
 365       },
 366       cancel(id) {
 367         check('analyze')
 368         const job = jobs.get(id)
 369         if (!job) retired.add(id)
 370         if (job?.result.state === 'running') {
 371           job.controller.abort()
 372           job.result = { state: 'cancelled' }
 373         }
 374       },
 375       discover: () => (active() ? [...allowed] : []),
 376       async search(input) {
 377         check('search')
 378         const assets = host.library.assets
 379         const { matches, ...page } = await host.track(rank(assets, input, host.options.similarity))
 380         check('search')
 381         if (assets !== host.library.assets) throw Error('STALE')
 382         const items = []
 383         for (const { a, reason } of matches) {
 384           const ref = reference(a)
 385           items.push({
 386             ref,
 387             name: a.name,
 388             version: a.version,
 389             folder: a.folder,
 390             color: a.color,
 391             reason,
 392             ...(allowed.has('details')
 393               ? {
 394                   draftKey: a.id,
 395                   origins: structuredClone(a.origins),
 396                   prompt: a.prompt,
 397                   revision: a.revision,
 398                   note: a.note,
 399                   source: a.source,
 400                 }
 401               : {}),
 402           })
 403         }
 404         return { items, ...page }
 405       },
 406       async preview(ref) {
 407         check('preview')
 408         const a = resolve(ref)
 409         return { png: a.preview, sha: a.sha }
 410       },
 411       async copy(ref) {
 412         check('copy')
 413         const a = resolve(ref)
 414         return { png: a.png, sha: a.sha }
 415       },
 416       propose(ref, prompt, companionRef, field = 'prompt', requestId, analysis) {
 417         if (field !== 'prompt' && field !== 'revision') throw Error('INVALID')
 418         check('propose')
 419         if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4096) throw Error('INVALID')
 420         const id = requestId ?? randomUUID()
 421         const request = JSON.stringify([ref, prompt, companionRef, field, analysis])
 422         if (checkSubmission(id, request) === 'repeat') return id
 423         const base = refs.get(ref)
 424         if (!base) throw Error('STALE')
 425         const companion = companionRef === undefined ? undefined : refs.get(companionRef)
 426         if (companionRef !== undefined && !companion) throw Error('STALE')
 427         let origin: Origin | undefined
 428         if (analysis) {
 429           check('analyze')
 430           const job = jobs.get(analysis)
 431           if (
 432             job?.result.state !== 'done' ||
 433             job.inputs[0].id !== base.id ||
 434             job.inputs[1]?.id !== companion?.id ||
 435             job.inputs[1]?.version !== companion?.version
 436           )
 437             throw Error('INVALID')
 438           origin = {
 439             model: host.options.model ?? '测试替身',
 440             inputs: job.inputs,
 441             question: job.question,
 442             edited: job.result.output !== prompt,
 443             location: 'local',
 444             cost: 0,
 445             consent: true,
 446           }
 447         }
 448         submissions.set(id, request)
 449         host.pending.set(id, { caller, base, companion, prompt, active, field, origin })
 450         return id
 451       },
 452       receipt(id) {
 453         check('receipt')
 454         if (host.expired.get(id) === caller) return { state: 'expired' }
 455         const done = host.library.receipts[id]
 456         if (done?.caller === caller) {
 457           const result = done.result
 458           if (result.state === 'conflict' && !allowed.has('details'))
 459             return { state: 'conflict', draft: result.draft }
 460           return { ...result }
 461         }
 462         const proposal = host.pending.get(id)
 463         if (!proposal && !done && !submissions.has(id)) submissions.set(id, null)
 464         return { state: proposal?.caller === caller && proposal.active() ? 'pending' : 'unknown' }
 465       },
```

### sdk.ts

```text
   1 export const version = '0.2-experimental'
   2 export type Right = 'search' | 'preview' | 'propose' | 'receipt' | 'analyze' | 'stage' | 'details' | 'copy'
   3 export interface Query {
   4   query: string
   5   folder?: string
   6   color?: string
   7   mode?: 'text' | 'rrf' | 'guided'
   8 }
   9 export interface Origin {
  10   model: string
  11   question: string
  12   inputs: { id: string; name: string; version: number }[]
  13   edited: boolean
  14   location: 'local'
  15   consent: true
  16   cost: 0
  17 }
  18 export type Origins = Partial<Record<'prompt' | 'revision', Origin>>
  19 type Reference<Kind extends string> = string & { readonly referenceKind?: Kind }
  20 export type AssetRef = Reference<'asset'>
  21 export type TemporaryRef = Reference<'temporary'>
  22 export type AnalysisId = Reference<'analysis'>
  23 export type ProposalId = Reference<'proposal'>
  24 export interface Hit {
  25   origins?: Origins
  26   draftKey?: string
  27   source?: string
  28   ref: AssetRef
  29   name: string
  30   version: number
  31   folder: string
  32   reason: string
  33   color: string
  34   revision?: string
  35   prompt?: string
  36   note?: string
  37 }
  38 export type Receipt =
  39   | { state: 'pending' | 'unknown' | 'committed' | 'rejected' | 'expired' }
  40   | { state: 'conflict'; current?: string; staleAttachment?: boolean; draft: string }
  41 export type Job = { state: 'running' | 'cancelled' | 'failed' } | { state: 'done'; output: string }
  42 export interface Client {
  43   stage(png: string, origin: { parent: AssetRef } | { source: string }): Promise<TemporaryRef>
  44   discard(ref: TemporaryRef): void
  45   offer(temp: TemporaryRef, requestId?: ProposalId): ProposalId
  46   start(
  47     refs: (AssetRef | TemporaryRef)[],
  48     question: string,
  49     consent: boolean,
  50     requestId?: AnalysisId,
  51   ): AnalysisId
  52   status(id: AnalysisId): Job
  53   cancel(id: AnalysisId): void
  54   discover(): Right[]
  55   search(
  56     input: Query,
  57   ): Promise<{ items: Hit[]; degraded: boolean; scope: number; coverage: number; total: number }>
  58   latest(ref: AssetRef): Pick<Hit, 'ref' | 'version' | 'prompt' | 'revision'>
  59   copy(ref: AssetRef): Promise<{ png: string; sha: string }>
  60   preview(ref: AssetRef): Promise<{ png: string; sha: string }>
  61   propose(
  62     ref: AssetRef,
  63     prompt: string,
  64     companion?: AssetRef,
  65     field?: 'revision' | 'prompt',
  66     requestId?: ProposalId,
  67     analysis?: AnalysisId,
  68   ): ProposalId
  69   receipt(id: ProposalId): Receipt
  70 }
  71 export type PluginEvent =
  72   | { type: 'selection'; sequence: number; refs: string[] }
  73   | { type: 'layout'; epoch: number; count: number }
  74   | { type: 'library'; sequence: number }
  75   | { type: 'reread' }
  76   | { type: 'invoke' }
  77   | { type: 'crash' }
  78 export type Contribution =
  79   | {
  80       type: 'register'
  81       api: typeof version
  82       permissions: ['selection', 'preview']
  83       panel: 'selection-preview'
  84       view: 'list'
  85       command: 'preview'
  86       when: 'selected'
  87     }
  88   | { type: 'snapshot' }
  89   | { type: 'rows'; epoch: number; labels: string[]; thumbnail: number }
  90   | { type: 'available'; sequence: number; enabled: boolean }
  91   | { type: 'preview'; sequence: number; ref: string }
```

### connectors.ts

```text
  36 const designClient = host.connect('design', [
  37   'search',
  38   'preview',
  39   'stage',
  40   'analyze',
  41   'receipt',
  42   'details',
  43   'copy',
  44 ])
  45 const { ref } = (await designClient.search({ query: 'mist', mode: 'text' })).items[0]
  46 const { png, sha } = await designClient.copy(ref)
  47 const grant = randomUUID()
  48 let url = '',
  49   proposal = '',
  50   answer = ''
  51 const analysisLabel = '仅本机分析 · ' + (interrupt || cancelOnly ? '测试替身' : 'Qwen4')
  52 const extensionClient = host.connect('browser-extension', ['stage', 'analyze', 'receipt'])
  53 const server = createServer(async (req, res) => {
  54   if (req.method === 'POST') {
  55     try {
  56       if (req.headers['x-lab'] !== grant || req.headers.origin !== url.slice(0, -1) || req.url !== '/capture')
  57         throw Error()
  58       let body = ''
  59       for await (const chunk of req) {
  60         body += chunk
  61         if (body.length > 200000) throw Error()
  62       }
  63       const {
  64         method,
  65         args: [arg, requestId],
  66       } = JSON.parse(body)
  67       let result
  68       switch (method) {
  69         case 'stage':
  70           if (arg !== png) throw Error()
  71           result = await extensionClient.stage(arg, { source: url })
  72           break
  73         case 'discard':
  74           extensionClient.discard(arg)
  75           result = true
  76           break
  77         case 'start':
  78           result = extensionClient.start([arg], '图中的瓶身文字是什么？只回答英文单词。', true, requestId)
  79           break
  80         case 'cancel':
  81           extensionClient.cancel(arg)
  82           result = true
  83           break
  84         case 'status':
  85           result = extensionClient.status(arg)
  86           if (result.state === 'done') answer = result.output
  87           break
  88         case 'offer':
  89           proposal = extensionClient.offer(arg, requestId)
  90           result = extensionClient.receipt(proposal).state
  91           break
  92         case 'lookup':
  93           result = extensionClient.receipt(arg).state
  94           break
  95         default:
  96           throw Error()
  97       }
  98       return res.end(JSON.stringify(result))
  99     } catch {
 100       res.writeHead(400)
 101       return res.end()
 102     }
```

### plugin-host.js

```text
 102       if (data.type === 'register') {
 103         if (
 104           registered ||
 105           data.panel !== 'selection-preview' ||
 106           data.api !== document.documentElement.dataset.api ||
 107           data.view !== 'list' ||
 108           data.command !== 'preview' ||
 109           data.when !== 'selected' ||
 110           JSON.stringify(data.permissions) !== '["selection","preview"]'
 111         )
 112           return clear()
 113         clearTimeout(timeout)
 114         $('pluginStatus').textContent = '已启用 · 只读选区与预览'
 131       if (data.type === 'rows') {
 132         if (data.epoch !== epoch || !grid.classList.contains('list')) return
 133         if (
 134           !Array.isArray(data.labels) ||
 135           data.labels.length !== grid.children.length ||
 136           data.labels.some((s) => typeof s !== 'string' || s.length > 20) ||
 137           !Number.isInteger(data.thumbnail) ||
 138           data.thumbnail < 60 ||
 139           data.thumbnail > 140
 140         )
 141           return clear()
 142         clearTimeout(timeout)
 143         grid.style.setProperty('--thumbnail', data.thumbnail + 'px')
 144         Array.from(grid.children).forEach((row, i) => {
 145           row.querySelector('.row-label')?.remove()
 146           const label = element('small', data.labels[i])
 147           label.className = 'row-label'
 148           row.querySelector('figcaption').prepend(label)
 149         })
 187   $('separate').onclick = async () => {
 188     if (!worker || !refs.size) return
 189     popup?.close()
 190     popup = window.open('about:blank', '_blank', 'popup,width=380,height=650')
 191     if (!popup) {
 192       $('error').textContent = '请允许本机预览窗口'
 193       return
 194     }
 195     popup.document.title = '有序预览'
 196     const target = popup
 197     const items = await verified(() => target === popup && !target.closed)
 198     if (target === popup && !target.closed && items)
 199       target.document.body.replaceChildren(...[...items.values()].map(image))
 200   }
```

### corpus.ts

```text
   1 import sharp from 'sharp'
   2 import { createHash } from 'node:crypto'
   3
   4 export const digest = (png: Buffer) => createHash('sha256').update(png).digest('hex')
   5 export const brief = '暗色背景，中间是绿色透明瓶子的护肤广告'
   6 const designs = [
   7   ['dew.png', '夜色', 'DEW', '护肤', brief, '#082e28', '#53e794'],
   8   ['mist.png', '微光', 'MIST', '护肤', brief, '#182223', '#8cc6a6'],
   9   ['dew.png', '微光', 'PEACH', '香氛', '粉色香水瓶', '#ffd7bf', '#ef726b'],
  10   ['orbit.png', '夜色', 'ORBIT 82', '天文', '星空中的蓝色行星', '#1a1946', '#6895fa'],
  11   ['sun.png', '微光', 'SOLEIL', '日出', '海面上的金色太阳', '#eed1a2', '#e15f22'],
  12   ['moon.png', '夜色', 'LUNE', '月亮', '夜空中的白色月亮', '#312323', '#fff0c7'],
  13 ]
  14 export async function material(png: Buffer) {
  15   const {
  16     dominant: { r, g, b },
  17   } = await sharp(png).stats()
  18   const preview = await sharp(png)
  19     .resize({ width: 320, height: 400, fit: 'inside', withoutEnlargement: true })
  20     .png()
  21     .toBuffer()
  22   return {
  23     preview: preview.toString('base64'),
  24     png: png.toString('base64'),
  25     sha: digest(png),
  26     color: '#' + Buffer.from([r, g, b]).toString('hex'),
  27   }
  28 }
  29 export async function corpus() {
  30   return Promise.all(
  31     designs.map(async ([name, folder, ocr, tag, description, bg, fg], i) => {
  32       const shape =
  33         i < 3
  34           ? `<ellipse cx="200" cy="411" rx="119" ry="15" opacity=".3"/><rect x="164" y="88" width="72" height="72" rx="9" fill="#bba887"/><rect x="126" y="150" width="148" height="255" rx="38" fill="url(#glass)" stroke="${fg}" stroke-width="3"/><rect x="143" y="184" width="6" height="176" rx="3" fill="white" opacity=".6"/>`
  35           : `<circle cx="200" cy="236" r="115" fill="${fg}"/><path d="M0 344 Q124 286 220 342T410 314V500H0Z" fill="#000" opacity=".3"/>`
  36       const xml = `<svg width="400" height="500" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="glass"><stop stop-color="${fg}"/><stop offset=".7" stop-color="${fg}" stop-opacity=".18"/><stop offset="1" stop-color="${fg}"/></linearGradient></defs><rect width="400" height="500" fill="${bg}"/>${shape}<g fill="white" text-anchor="middle" font-family="Helvetica"><text x="200" y="54" letter-spacing="5" font-size="15">STUDIO / 0${i + 1}</text><text x="200" y="271" font-size="32" letter-spacing="4">${ocr}</text><text x="200" y="464" font-size="13" letter-spacing="5">FORM  &amp;  LIGHT</text></g></svg>`
  37       const png = await sharp(Buffer.from(xml)).png().toBuffer()
  38       return {
  39         id: String(i),
  40         name,
  41         folder,
  42         ocr,
  43         tag,
  44         description,
  45         version: 1,
  46         prompt: '',
  47         note: '保留笔记',
  48         suggestion: '未确认灵感',
  49         ...(await material(png)),
  50       }
  51     }),
  52   )
  53 }
  54 export type Asset = Awaited<ReturnType<typeof corpus>>[number] & {
  55   source?: string
  56   revision?: string
  57   origins?: import('./sdk.ts').Origins
  58 }
```

### REPORT.md

```text
   3 **建议继续做受控接入。暂不替换正式工作台，也不开放第三方执行。** 选区、双草稿和显式送审可以先行。两个阻碍默认混合搜索的实测问题是冷查询等待和空目标误报。实验 Host 证明小型契约可运行，尚未接入生产资料库的租约、SQLite、恢复和完整授权。执行方法见[运行说明](README.md)，比较口径见[实验规则](PROTOCOL.md)。[独立审查与修复](REVIEW.md)逐项列出初版偏差和复验。
  18 - 同一搜索在两个文件夹分别勾选，切换后改变勾选不改变本次附件。按更新才重取顺序。搜索回车受组字保护，助手只响应确认按钮。返回搜索保留查询、筛选、草稿与滚动。等待时保留现有结果，按下指针时保留原顺序并提示重新查询，过期查询按代次丢弃。取消、迟到、越权、切空库和失效引用由 [Host 行为测试](host.test.ts)核对。尚未覆盖实际输入法候选、跨进程断网和所有指针竞争。
  19 - [双端实测](results/real.json)由 Electron 查询和勾选、两张合成图转为 JPEG 送 Qwen4-35B-A3B + Splash、检查器采纳、Chrome 重载回读。回车到首项可点 36.17 秒，至选完两图 36.22 秒，发送到检查器 56.01 秒，各一次，期间另有回归测试运行。两端页面在本次交互期间观察到的外部请求为零。结果认出 DEW、MIST 及背景差异，但要求「只返回提示词」仍附描述。原文可编辑，不应自动写入。检查器可选第一张图的提示词或修改建议。两字段分别保存，第二张换版会阻止提交。每个字段单独记录提问、模型、输入身份及版本、执行位置、同意和零费用、正文是否有修改和人工确认状态。内容差异不能证明改写者身份。重开实验库回读，缺少 details 的客户端不返回这些字段。正式事务与恢复仍待接入。
  20 - 最初提交响应丢失后刷新无法核对。现以传输层在真实提交后丢弃响应，刷新可查原回执。另一端旧建议显示当前内容并保留草稿。建案请求未到时，查原号会作废迟到请求，同一会话刷新后仍可编辑并重新送审。会话续期时清除原引用，保留文字，需重新分析并核对新建议。若仅批准请求未到，查到 pending 后允许再确认同一提案。任务状态查询中断可核对原任务，不会再次发起推理。拒绝、重查、重开版本只增加一次及原图 SHA-256 不变另经 Host 测试。原分析号在发出前生成，刷新后可以核对或取消。检查器按库、首图和字段保留本标签页手改内容，重开时显示新建议、当前版本和旧稿。冲突要明确采用新版本为基准，第二张换版需重新选图。到期后手动续期会轮换会话，清除旧选区，核对原提案是否过期或已提交。关页、进程中断、切库后不承诺恢复。正式系统应沿用原草稿与票据，不能凭恢复内容重获权限。
  21 - 视觉按 DESIGN 的底部浮层、窄导航、内容优先、整页设置和 INTERACTIONS 的反馈与焦点核对。1180×800 桌面、1280×720 网页及 420×720 深色网页可看到选区、版本、发送限制与按钮，底部为独立可滚动区。长回答在检查器内滚动。窄窗操作区占用较多画面。原型使用文字导航和网页材质，640×720 网页 CSS 放大到 125% 时曾丢失顶部导航，修复后已核对导航、设置与助手可见。未对齐所有图标、原生材质和系统缩放组合，未取得视觉定稿。截图保存在 .scratch/gallery 的 local-before、local-review、local-readback 和 dark-narrow。
  25 [语料](corpus.ts)六幅独立生成的海报，ID 0–5 对应 DEW、MIST、PEACH、ORBIT、SOLEIL、LUNE。DEW 与 PEACH 同名不同内容。OCR 字段取绘制文字的真值，主色用 sharp 的 dominant 估计，未运行 OCR 识别或测量颜色比例。目标从图面定义手工标注，没有独立人员盲审。中文示例与两条描述相同，不能单凭它证明视觉理解。
  26
  27 [逐题排名、余弦、编码及内存](results/quality.json)使用 #37 已有 google/embeddinggemma-2，修订 f9972ac，CPU 768 维，SearchQuery 与 RGB 图文配置。六图和八问同一批离线编码，峰值 3,383,197,696 字节。三种策略用相同输入。单题 ms 只计已有分数下的 Host 排序。阈值 0.20 沿用预设，未在留出题上调参。废弃模型未纳入结果。
  28
  29 | 策略 | 正例 Hit@5 | MRR | 两个空目标中误报题数 | 错失 |
  30 | --- | ---: | ---: | ---: | --- |
  31 | 文字 | 5/6 | 0.833 | 0 | 英文绿瓶描述 |
  32 | RRF | 6/6 | 1.000 | 2 | 帆船与未确认灵感均返回全部六张 |
  33 | 先精确命中，再以阈值限制图文候选 | 6/6 | 1.000 | 2 | 与 RRF 各题次序相同 |
  34
  35 另用相同分数单测硬范围。限定主色 #182828 只剩 MIST。仅提供第一张图的真实分数时覆盖 1/6，MIST 仍凭描述命中。确认一条提示词后，同名 DEW 与 PEACH 分别读到 v2 和 v1。48 个余弦值在 0.507–0.735 之间，没有真实候选被 0.20 排除。受控 0.199、0.200、0.201 另验下限包含等号、文字命中仍保留。以上附加测试不计入预定分母，未实测生产索引损坏。
  36
  37 未确认建议未作为文字证据。语义仍可能召回无关图片，不能把近邻当成标签或事实。建议保留文字快路、精确身份和硬范围，已准备图文空间时异步展示可接受的补充结果，指针操作期间不要重排。先在更大独立语料校准空结果、部分覆盖和中英文召回。不能据此宣布阈值有效。实验每次冷查询重建六图，禁止照搬到正式交互。
  73 ## 扩展接入与证据界限
  74
  75 - [公开样例](results/sample.json)从空目录复制公开类型、参考插件和驱动，运行 Node，无私有依赖。Worker 启动到事件验证 18.25 ms，不含复制或人工开发。0.2 声明选区预览面板、命令、清单布局，插件计算行标签和缩略图宽度，宿主校验序号、行数、尺寸与代次。验证漏收后重读全部选区、第二张换版仅撤销第二项、临时断网保留勾选、关闭后迟到结果不重开、搜索与预览重读交错时恢复最新选区、切库释放、重新启用、独立窗口关闭重开、扩权及不兼容拒绝、故障恢复和卸载后已存内容可读。切库回调仅尽力送达，强制回收由宿主执行。未验证跨重启窗口恢复、任意第三方代码、签名、升级迁移及 CPU 或内存硬隔离。CSP 和启动超时不足以授权第三方运行。
  76 - [同任务对照](results/access.json)在同一 Host 取得 MIST 受限预览，三条路径解码像素摘要相同，撤权或停用后失效，重新授权或启用后恢复。各 3 次，p50 / 最坏分别为插件 63.46 / 75.27 ms、连接器 1.25 / 1.33 ms、内存 MCP 1.71 / 2.86 ms，均未超 500 ms。计时不含授权和选图，插件包含页面点击。工作台选区用事件和面板，独立应用用具名调用，Agent 用能力发现和资源读取。传输和交互成本不同，不能据此选最快通道。
  77 - [Chrome MV3](results/extension.json)在受控页面临时分析得到 MIST 后放弃，仍为 6 项。再次分析并送审，网页批准才变为 7，桌面回读来源一致。[另测中途取消](results/cancel.json)用可控延迟替身证明收到取消、迟到输出未收录。[取消和送审中断](results/interrupt.json)使用真实扩展与推理替身，先点取消即移除送审入口。状态查询与取消连续断开时只提供重试取消，恢复后仍可放弃采集。送审请求未到时核对不建案，送审响应丢失后批准，收到空对象或未知状态仍可按原号查询，恢复后显示已收录，库中共 7 项。[Blender](results/blender.json)实际把 400×500 PNG 副本置入平面材质，另存 200×250 派生图，桌面批准、网页回读父摘要，原件哈希未变。未找到 Photoshop UXP 开发加载环境，未向个人安装写插件，Photoshop 未验。
  78 - [真实 stdio](results/harness.json)用官方 MCP SDK 1.32.2，子进程客户端通过标准流发现六个工具、查找和读取预览、发起双图分析并送审。客户端先看到 pending，桌面核对批准后读到 committed，网页重新打开能看到文本。子进程同步信号仅用于等待审批与传回断言。模型文本没有执行权。[内存传输测试](integrations.test.ts)另验越权、撤销、切库与重连。浏览器、设计软件和 Agent 各启动新的实验工作台，每次共享该轮的 Host 和可信审阅页面，未接管生产进程。
  79 - [Eagle 生命周期](https://developer.eagle.cool/plugin-api/zh-cn/api/event)提供创建、退出和切库回调参考。建议按库代次发送失效及完整快照，主动释放订阅。[MCP 传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)的 stdio 适合单一受控父进程，Streamable HTTP 适合已有多客户端 Host，但需要独立连接验证、会话恢复和撤销测试。[Chrome 原生消息](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)可减少通用回环入口，需为浏览器配套安装及来源约束。后二者未作实测比较。工具负责动作、资源传预览，模板不代替推理；内部助手出站不在此实验开放。
  80
  81 ## 依赖顺序和放行条件
  82
  83 1. 用正式命名客户端适配公开类型，以现有租约、预览、Copy、创作事务及幂等回执为唯一提交方。迁移实验的双图版本校验、撤权排空和独立字段，补齐关页草稿。出现越权、重复提交、串库或原件摘要变化立即停用新入口，保留旧数据和正式恢复通路。
  84 2. 先在双端验证收起导航、双草稿和明确送审。保持旧入口可回退。用真实输入法、放大、断线、换版和同库性能对照再决定布局。素材版本变化应冻结旧建议，提示重新核对，不能自动随选区改写。
  85 3. 将 Gemma 作为独立空间准备、校验和补差，复用已校验向量。比较冷启动和常驻内存，再决定是否默认开启。Splash 继续显式发送、取消和模型资源核对。云端仍需另行决定发送内容、目的地与费用，不改变现有配置。
  86 4. 先验证受限命令与声明式布局的兼容回退，再做跨进程资源限制、撤权、插件包签名和卸载。按需接入浏览器原生消息、UXP 与 MCP。独立第三方完成开发、升级与失败恢复前不承诺稳定 SDK。视觉取向、可替换上限、云端政策、支持期限和分发方式仍由产品负责人选择。
  94 正式源码基线 fd899aba，原型 8bd54022，上一轮修复 5204bd12。本轮只改实验目录，直接从 TypeScript 和静态文件启动。[文件摘要](results/candidate.sha256)用 `shasum -a 256 -c results/candidate.sha256` 核对。运行命令见 [README](README.md)。末轮对照 42 个候选文件的 SHA-256，从五份性能结果的 297 个原始样本复算 39 组样本数、中位数、p95、最大值和超预算次数。分批实测，插件压力计时早于回执编号显示及会话续期收尾，同库万条结果取自 fa623baf 上新增的压测脚本，真实双图检索与检查器在 6b40162a 时复测，接入预览、扩展、Blender 和 MCP 在最后一批修复中复测。表内预览计时、Blender 和带模型的 MCP 实测早于最终的前端模块拆分，不能当作每次提交的性能保证。拆分后另跑无模型 stdio 送审和三路预览，已确认回执由 pending 变为 committed，网页可回读，预览像素摘要一致，撤权和恢复通过。[发送前](results/local-before.png)、[检查器](results/local-review.png)、[网页回读](results/local-readback.png)、[窄窗](results/dark-narrow.png) 与 [放大](results/zoom-list.png) 均为合成库截图。
  95
  96 - 上轮正式专项记录保存在 .scratch/gallery 的 related.log、related-browser.log、platform-python.log。本轮正式工作台实测以 [五项摘要](results/recheck.json) 为准。没有重跑全平台、Windows 或安装包验证。
  97 - 本轮实验包执行 `npm run check`、`npm test`，以及运行说明的样例、模型、连接器、MCP 和计时命令。初轮 45 项，6b40162a 上 54 项，末轮 58 项全部通过，无跳过。完整测试日志在 .scratch/gallery/final-74.log。Blender use_nodes 弃用警告不影响本次置入、另存与原件核对。受控组字、取消与传输故障不能代替真实输入法或物理断网测试。
```

## 8 · 本机依赖附录

<details><summary>node_modules（非项目源码，按目录分组，文件名后为逻辑行数或二进制字节）</summary>

```text
node_modules/.bin/  esbuild=223  node-which=52  prettier=49  tsx=55
node_modules/  .package-lock.json=1324
node_modules/@esbuild/darwin-arm64/  README.md=3  package.json=20
node_modules/@esbuild/darwin-arm64/bin/  esbuild=10590882B
node_modules/@hono/node-server/  LICENSE=21  README.md=450  package.json=128
node_modules/@hono/node-server/dist/  conninfo.cjs=22  conninfo.d.cts=11  conninfo.d.mts=11  conninfo.mjs=20  constants-BLSFu_RU.mjs=5  constants-BXAKTxRC.cjs=11  early-hints.cjs=35  early-hints.d.cts=16  early-hints.d.mts=16  early-hints.mjs=33  index.cjs=1402  index.d.cts=101  index.d.mts=101  index.mjs=1397  serve-static.cjs=166  serve-static.d.cts=19  serve-static.d.mts=19  serve-static.mjs=165
node_modules/@hono/node-server/dist/utils/  response.cjs=8  response.d.cts=4  response.d.mts=4  response.mjs=7  stream.cjs=65  stream.d.cts=6  stream.d.mts=6  stream.mjs=64
node_modules/@modelcontextprotocol/sdk/  LICENSE=21  README.md=178  package.json=165
node_modules/@modelcontextprotocol/sdk/dist/cjs/client/  auth-extensions.d.ts=231  auth-extensions.d.ts.map=1  auth-extensions.js=320  auth-extensions.js.map=1  auth.d.ts=473  auth.d.ts.map=1  auth.js=1046  auth.js.map=1  index.d.ts=591  index.d.ts.map=1  index.js=618  index.js.map=1  middleware.d.ts=169  middleware.d.ts.map=1  middleware.js=252  middleware.js.map=1  sse.d.ts=94  sse.d.ts.map=1  sse.js=224  sse.js.map=1  stdio.d.ts=84  stdio.d.ts.map=1  stdio.js=202  stdio.js.map=1  streamableHttp.d.ts=184  streamableHttp.d.ts.map=1  streamableHttp.js=497  streamableHttp.js.map=1  websocket.d.ts=17  websocket.d.ts.map=1  websocket.js=58  websocket.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/examples/client/  elicitationUrlExample.d.ts=2  elicitationUrlExample.d.ts.map=1  elicitationUrlExample.js=680  elicitationUrlExample.js.map=1  multipleClientsParallel.d.ts=2  multipleClientsParallel.d.ts.map=1  multipleClientsParallel.js=134  multipleClientsParallel.js.map=1  parallelToolCallsClient.d.ts=2  parallelToolCallsClient.d.ts.map=1  parallelToolCallsClient.js=176  parallelToolCallsClient.js.map=1  simpleClientCredentials.d.ts=21  simpleClientCredentials.d.ts.map=1  simpleClientCredentials.js=79  simpleClientCredentials.js.map=1  simpleOAuthClient.d.ts=3  simpleOAuthClient.d.ts.map=1  simpleOAuthClient.js=397  simpleOAuthClient.js.map=1  simpleOAuthClientProvider.d.ts=26  simpleOAuthClientProvider.d.ts.map=1  simpleOAuthClientProvider.js=51  simpleOAuthClientProvider.js.map=1  simpleStreamableHttp.d.ts=2  simpleStreamableHttp.d.ts.map=1  simpleStreamableHttp.js=857  simpleStreamableHttp.js.map=1  simpleTaskInteractiveClient.d.ts=10  simpleTaskInteractiveClient.d.ts.map=1  simpleTaskInteractiveClient.js=157  simpleTaskInteractiveClient.js.map=1  ssePollingClient.d.ts=2  ssePollingClient.d.ts.map=1  ssePollingClient.js=95  ssePollingClient.js.map=1  streamableHttpWithSseFallbackClient.d.ts=2  streamableHttpWithSseFallbackClient.d.ts.map=1  streamableHttpWithSseFallbackClient.js=168  streamableHttpWithSseFallbackClient.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/examples/server/  demoInMemoryOAuthProvider.d.ts=80  demoInMemoryOAuthProvider.d.ts.map=1  demoInMemoryOAuthProvider.js=205  demoInMemoryOAuthProvider.js.map=1  elicitationFormExample.d.ts=2  elicitationFormExample.d.ts.map=1  elicitationFormExample.js=503  elicitationFormExample.js.map=1  elicitationUrlExample.d.ts=2  elicitationUrlExample.d.ts.map=1  elicitationUrlExample.js=698  elicitationUrlExample.js.map=1  honoWebStandardStreamableHttp.d.ts=10  honoWebStandardStreamableHttp.d.ts.map=1  honoWebStandardStreamableHttp.js=85  honoWebStandardStreamableHttp.js.map=1  jsonResponseStreamableHttp.d.ts=2  jsonResponseStreamableHttp.d.ts.map=1  jsonResponseStreamableHttp.js=210  jsonResponseStreamableHttp.js.map=1  mcpServerOutputSchema.d.ts=7  mcpServerOutputSchema.d.ts.map=1  mcpServerOutputSchema.js=95  mcpServerOutputSchema.js.map=1  progressExample.d.ts=12  progressExample.d.ts.map=1  progressExample.js=49  progressExample.js.map=1  simpleSseServer.d.ts=2  simpleSseServer.d.ts.map=1  simpleSseServer.js=168  simpleSseServer.js.map=1  simpleStatelessStreamableHttp.d.ts=2  simpleStatelessStreamableHttp.d.ts.map=1  simpleStatelessStreamableHttp.js=166  simpleStatelessStreamableHttp.js.map=1  simpleStreamableHttp.d.ts=2  simpleStreamableHttp.d.ts.map=1  simpleStreamableHttp.js=790  simpleStreamableHttp.js.map=1  simpleTaskInteractive.d.ts=12  simpleTaskInteractive.d.ts.map=1  simpleTaskInteractive.js=643  simpleTaskInteractive.js.map=1  sseAndStreamableHttpCompatibleServer.d.ts=2  sseAndStreamableHttpCompatibleServer.d.ts.map=1  sseAndStreamableHttpCompatibleServer.js=294  sseAndStreamableHttpCompatibleServer.js.map=1  ssePollingExample.d.ts=2  ssePollingExample.d.ts.map=1  ssePollingExample.js=154  ssePollingExample.js.map=1  standaloneSseWithGetStreamableHttp.d.ts=2  standaloneSseWithGetStreamableHttp.d.ts.map=1  standaloneSseWithGetStreamableHttp.js=172  standaloneSseWithGetStreamableHttp.js.map=1  toolWithSampleServer.d.ts=2  toolWithSampleServer.d.ts.map=1  toolWithSampleServer.js=73  toolWithSampleServer.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/examples/shared/  inMemoryEventStore.d.ts=31  inMemoryEventStore.d.ts.map=1  inMemoryEventStore.js=69  inMemoryEventStore.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/experimental/  index.d.ts=13  index.d.ts.map=1  index.js=29  index.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/experimental/tasks/  client.d.ts=121  client.d.ts.map=1  client.js=188  client.js.map=1  helpers.d.ts=47  helpers.d.ts.map=1  helpers.js=68  helpers.js.map=1  index.d.ts=16  index.d.ts.map=1  index.js=39  index.js.map=1  interfaces.d.ts=236  interfaces.d.ts.map=1  interfaces.js=19  interfaces.js.map=1  mcp-server.d.ts=77  mcp-server.d.ts.map=1  mcp-server.js=36  mcp-server.js.map=1  server.d.ts=170  server.d.ts.map=1  server.js=250  server.js.map=1  types.d.ts=10  types.d.ts.map=1  types.js=28  types.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/experimental/tasks/stores/  in-memory.d.ts=103  in-memory.d.ts.map=1  in-memory.js=268  in-memory.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/  inMemory.d.ts=31  inMemory.d.ts.map=1  inMemory.js=51  inMemory.js.map=1  package.json=1  spec.types.d.ts=2311  spec.types.d.ts.map=1  spec.types.js=27  spec.types.js.map=1  types.d.ts=8168  types.d.ts.map=1  types.js=2105  types.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/server/auth/  clients.d.ts=19  clients.d.ts.map=1  clients.js=3  clients.js.map=1  errors.d.ts=148  errors.d.ts.map=1  errors.js=202  errors.js.map=1  provider.d.ts=68  provider.d.ts.map=1  provider.js=3  provider.js.map=1  router.d.ts=101  router.d.ts.map=1  router.js=128  router.js.map=1  types.d.ts=32  types.d.ts.map=1  types.js=3  types.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/server/auth/handlers/  authorize.d.ts=24  authorize.d.ts.map=1  authorize.js=201  authorize.js.map=1  metadata.d.ts=4  metadata.d.ts.map=1  metadata.js=21  metadata.js.map=1  register.d.ts=29  register.d.ts.map=1  register.js=77  register.js.map=1  revoke.d.ts=13  revoke.d.ts.map=1  revoke.js=65  revoke.js.map=1  token.d.ts=13  token.d.ts.map=1  token.js=136  token.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/server/auth/middleware/  allowedMethods.d.ts=9  allowedMethods.d.ts.map=1  allowedMethods.js=21  allowedMethods.js.map=1  bearerAuth.d.ts=43  bearerAuth.d.ts.map=1  bearerAuth.js=91  bearerAuth.js.map=1  clientAuth.d.ts=19  clientAuth.d.ts.map=1  clientAuth.js=71  clientAuth.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/server/auth/providers/  proxyProvider.d.ts=49  proxyProvider.d.ts.map=1  proxyProvider.js=162  proxyProvider.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/server/  completable.d.ts=38  completable.d.ts.map=1  completable.js=48  completable.js.map=1  express.d.ts=45  express.d.ts.map=1  express.js=58  express.js.map=1  index.d.ts=196  index.d.ts.map=1  index.js=433  index.js.map=1  mcp.d.ts=375  mcp.d.ts.map=1  mcp.js=976  mcp.js.map=1  requestBody.d.ts=25  requestBody.d.ts.map=1  requestBody.js=64  requestBody.js.map=1  sse.d.ts=82  sse.d.ts.map=1  sse.js=172  sse.js.map=1  sseKeepAlive.d.ts=5  sseKeepAlive.d.ts.map=1  sseKeepAlive.js=17  sseKeepAlive.js.map=1  stdio.d.ts=36  stdio.d.ts.map=1  stdio.js=88  stdio.js.map=1  streamableHttp.d.ts=122  streamableHttp.d.ts.map=1  streamableHttp.js=165  streamableHttp.js.map=1  webStandardStreamableHttp.d.ts=298  webStandardStreamableHttp.d.ts.map=1  webStandardStreamableHttp.js=965  webStandardStreamableHttp.js.map=1  zod-compat.d.ts=84  zod-compat.d.ts.map=1  zod-compat.js=263  zod-compat.js.map=1  zod-json-schema-compat.d.ts=12  zod-json-schema-compat.d.ts.map=1  zod-json-schema-compat.js=79  zod-json-schema-compat.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/server/middleware/  hostHeaderValidation.d.ts=32  hostHeaderValidation.d.ts.map=1  hostHeaderValidation.js=80  hostHeaderValidation.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/shared/  auth-utils.d.ts=23  auth-utils.d.ts.map=1  auth-utils.js=48  auth-utils.js.map=1  auth.d.ts=243  auth.d.ts.map=1  auth.js=234  auth.js.map=1  mediaType.d.ts=32  mediaType.d.ts.map=1  mediaType.js=64  mediaType.js.map=1  metadataUtils.d.ts=16  metadataUtils.d.ts.map=1  metadataUtils.js=25  metadataUtils.js.map=1  protocol.d.ts=444  protocol.d.ts.map=1  protocol.js=1142  protocol.js.map=1  responseMessage.d.ts=45  responseMessage.d.ts.map=1  responseMessage.js=23  responseMessage.js.map=1  stdio.d.ts=18  stdio.d.ts.map=1  stdio.js=46  stdio.js.map=1  toolNameValidation.d.ts=31  toolNameValidation.d.ts.map=1  toolNameValidation.js=97  toolNameValidation.js.map=1  transport.d.ts=99  transport.d.ts.map=1  transport.js=120  transport.js.map=1  uriTemplate.d.ts=25  uriTemplate.d.ts.map=1  uriTemplate.js=243  uriTemplate.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/cjs/validation/  ajv-provider.d.ts=53  ajv-provider.d.ts.map=1  ajv-provider.js=94  ajv-provider.js.map=1  cfworker-provider.d.ts=51  cfworker-provider.d.ts.map=1  cfworker-provider.js=69  cfworker-provider.js.map=1  index.d.ts=29  index.d.ts.map=1  index.js=30  index.js.map=1  types.d.ts=65  types.d.ts.map=1  types.js=3  types.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/client/  auth-extensions.d.ts=231  auth-extensions.d.ts.map=1  auth-extensions.js=290  auth-extensions.js.map=1  auth.d.ts=473  auth.d.ts.map=1  auth.js=1021  auth.js.map=1  index.d.ts=591  index.d.ts.map=1  index.js=613  index.js.map=1  middleware.d.ts=169  middleware.d.ts.map=1  middleware.js=245  middleware.js.map=1  sse.d.ts=94  sse.d.ts.map=1  sse.js=219  sse.js.map=1  stdio.d.ts=84  stdio.d.ts.map=1  stdio.js=194  stdio.js.map=1  streamableHttp.d.ts=184  streamableHttp.d.ts.map=1  streamableHttp.js=492  streamableHttp.js.map=1  websocket.d.ts=17  websocket.d.ts.map=1  websocket.js=54  websocket.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/examples/client/  elicitationUrlExample.d.ts=2  elicitationUrlExample.d.ts.map=1  elicitationUrlExample.js=678  elicitationUrlExample.js.map=1  multipleClientsParallel.d.ts=2  multipleClientsParallel.d.ts.map=1  multipleClientsParallel.js=132  multipleClientsParallel.js.map=1  parallelToolCallsClient.d.ts=2  parallelToolCallsClient.d.ts.map=1  parallelToolCallsClient.js=174  parallelToolCallsClient.js.map=1  simpleClientCredentials.d.ts=21  simpleClientCredentials.d.ts.map=1  simpleClientCredentials.js=77  simpleClientCredentials.js.map=1  simpleOAuthClient.d.ts=3  simpleOAuthClient.d.ts.map=1  simpleOAuthClient.js=395  simpleOAuthClient.js.map=1  simpleOAuthClientProvider.d.ts=26  simpleOAuthClientProvider.d.ts.map=1  simpleOAuthClientProvider.js=47  simpleOAuthClientProvider.js.map=1  simpleStreamableHttp.d.ts=2  simpleStreamableHttp.d.ts.map=1  simpleStreamableHttp.js=855  simpleStreamableHttp.js.map=1  simpleTaskInteractiveClient.d.ts=10  simpleTaskInteractiveClient.d.ts.map=1  simpleTaskInteractiveClient.js=155  simpleTaskInteractiveClient.js.map=1  ssePollingClient.d.ts=2  ssePollingClient.d.ts.map=1  ssePollingClient.js=93  ssePollingClient.js.map=1  streamableHttpWithSseFallbackClient.d.ts=2  streamableHttpWithSseFallbackClient.d.ts.map=1  streamableHttpWithSseFallbackClient.js=166  streamableHttpWithSseFallbackClient.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/examples/server/  demoInMemoryOAuthProvider.d.ts=80  demoInMemoryOAuthProvider.d.ts.map=1  demoInMemoryOAuthProvider.js=196  demoInMemoryOAuthProvider.js.map=1  elicitationFormExample.d.ts=2  elicitationFormExample.d.ts.map=1  elicitationFormExample.js=501  elicitationFormExample.js.map=1  elicitationUrlExample.d.ts=2  elicitationUrlExample.d.ts.map=1  elicitationUrlExample.js=693  elicitationUrlExample.js.map=1  honoWebStandardStreamableHttp.d.ts=10  honoWebStandardStreamableHttp.d.ts.map=1  honoWebStandardStreamableHttp.js=60  honoWebStandardStreamableHttp.js.map=1  jsonResponseStreamableHttp.d.ts=2  jsonResponseStreamableHttp.d.ts.map=1  jsonResponseStreamableHttp.js=185  jsonResponseStreamableHttp.js.map=1  mcpServerOutputSchema.d.ts=7  mcpServerOutputSchema.d.ts.map=1  mcpServerOutputSchema.js=70  mcpServerOutputSchema.js.map=1  progressExample.d.ts=12  progressExample.d.ts.map=1  progressExample.js=47  progressExample.js.map=1  simpleSseServer.d.ts=2  simpleSseServer.d.ts.map=1  simpleSseServer.js=143  simpleSseServer.js.map=1  simpleStatelessStreamableHttp.d.ts=2  simpleStatelessStreamableHttp.d.ts.map=1  simpleStatelessStreamableHttp.js=141  simpleStatelessStreamableHttp.js.map=1  simpleStreamableHttp.d.ts=2  simpleStreamableHttp.d.ts.map=1  simpleStreamableHttp.js=765  simpleStreamableHttp.js.map=1  simpleTaskInteractive.d.ts=12  simpleTaskInteractive.d.ts.map=1  simpleTaskInteractive.js=641  simpleTaskInteractive.js.map=1  sseAndStreamableHttpCompatibleServer.d.ts=2  sseAndStreamableHttpCompatibleServer.d.ts.map=1  sseAndStreamableHttpCompatibleServer.js=269  sseAndStreamableHttpCompatibleServer.js.map=1  ssePollingExample.d.ts=2  ssePollingExample.d.ts.map=1  ssePollingExample.js=149  ssePollingExample.js.map=1  standaloneSseWithGetStreamableHttp.d.ts=2  standaloneSseWithGetStreamableHttp.d.ts.map=1  standaloneSseWithGetStreamableHttp.js=170  standaloneSseWithGetStreamableHttp.js.map=1  toolWithSampleServer.d.ts=2  toolWithSampleServer.d.ts.map=1  toolWithSampleServer.js=48  toolWithSampleServer.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/examples/shared/  inMemoryEventStore.d.ts=31  inMemoryEventStore.d.ts.map=1  inMemoryEventStore.js=65  inMemoryEventStore.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/experimental/  index.d.ts=13  index.d.ts.map=1  index.js=13  index.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/experimental/tasks/  client.d.ts=121  client.d.ts.map=1  client.js=184  client.js.map=1  helpers.d.ts=47  helpers.d.ts.map=1  helpers.js=64  helpers.js.map=1  index.d.ts=16  index.d.ts.map=1  index.js=20  index.js.map=1  interfaces.d.ts=236  interfaces.d.ts.map=1  interfaces.js=16  interfaces.js.map=1  mcp-server.d.ts=77  mcp-server.d.ts.map=1  mcp-server.js=32  mcp-server.js.map=1  server.d.ts=170  server.d.ts.map=1  server.js=246  server.js.map=1  types.d.ts=10  types.d.ts.map=1  types.js=10  types.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/experimental/tasks/stores/  in-memory.d.ts=103  in-memory.d.ts.map=1  in-memory.js=263  in-memory.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/  inMemory.d.ts=31  inMemory.d.ts.map=1  inMemory.js=47  inMemory.js.map=1  package.json=1  spec.types.d.ts=2311  spec.types.d.ts.map=1  spec.types.js=24  spec.types.js.map=1  types.d.ts=8168  types.d.ts.map=1  types.js=2065  types.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/server/auth/  clients.d.ts=19  clients.d.ts.map=1  clients.js=2  clients.js.map=1  errors.d.ts=148  errors.d.ts.map=1  errors.js=180  errors.js.map=1  provider.d.ts=68  provider.d.ts.map=1  provider.js=2  provider.js.map=1  router.d.ts=101  router.d.ts.map=1  router.js=118  router.js.map=1  types.d.ts=32  types.d.ts.map=1  types.js=2  types.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/server/auth/handlers/  authorize.d.ts=24  authorize.d.ts.map=1  authorize.js=171  authorize.js.map=1  metadata.d.ts=4  metadata.d.ts.map=1  metadata.js=15  metadata.js.map=1  register.d.ts=29  register.d.ts.map=1  register.js=71  register.js.map=1  revoke.d.ts=13  revoke.d.ts.map=1  revoke.js=59  revoke.js.map=1  token.d.ts=13  token.d.ts.map=1  token.js=107  token.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/server/auth/middleware/  allowedMethods.d.ts=9  allowedMethods.d.ts.map=1  allowedMethods.js=18  allowedMethods.js.map=1  bearerAuth.d.ts=43  bearerAuth.d.ts.map=1  bearerAuth.js=88  bearerAuth.js.map=1  clientAuth.d.ts=19  clientAuth.d.ts.map=1  clientAuth.js=45  clientAuth.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/server/auth/providers/  proxyProvider.d.ts=49  proxyProvider.d.ts.map=1  proxyProvider.js=158  proxyProvider.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/server/  completable.d.ts=38  completable.d.ts.map=1  completable.js=41  completable.js.map=1  express.d.ts=45  express.d.ts.map=1  express.js=52  express.js.map=1  index.d.ts=196  index.d.ts.map=1  index.js=429  index.js.map=1  mcp.d.ts=375  mcp.d.ts.map=1  mcp.js=971  mcp.js.map=1  requestBody.d.ts=25  requestBody.d.ts.map=1  requestBody.js=58  requestBody.js.map=1  sse.d.ts=82  sse.d.ts.map=1  sse.js=165  sse.js.map=1  sseKeepAlive.d.ts=5  sseKeepAlive.d.ts.map=1  sseKeepAlive.js=13  sseKeepAlive.js.map=1  stdio.d.ts=36  stdio.d.ts.map=1  stdio.js=81  stdio.js.map=1  streamableHttp.d.ts=122  streamableHttp.d.ts.map=1  streamableHttp.js=161  streamableHttp.js.map=1  webStandardStreamableHttp.d.ts=298  webStandardStreamableHttp.d.ts.map=1  webStandardStreamableHttp.js=961  webStandardStreamableHttp.js.map=1  zod-compat.d.ts=84  zod-compat.d.ts.map=1  zod-compat.js=228  zod-compat.js.map=1  zod-json-schema-compat.d.ts=12  zod-json-schema-compat.d.ts.map=1  zod-json-schema-compat.js=51  zod-json-schema-compat.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/server/middleware/  hostHeaderValidation.d.ts=32  hostHeaderValidation.d.ts.map=1  hostHeaderValidation.js=76  hostHeaderValidation.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/shared/  auth-utils.d.ts=23  auth-utils.d.ts.map=1  auth-utils.js=44  auth-utils.js.map=1  auth.d.ts=243  auth.d.ts.map=1  auth.js=208  auth.js.map=1  mediaType.d.ts=32  mediaType.d.ts.map=1  mediaType.js=57  mediaType.js.map=1  metadataUtils.d.ts=16  metadataUtils.d.ts.map=1  metadataUtils.js=22  metadataUtils.js.map=1  protocol.d.ts=444  protocol.d.ts.map=1  protocol.js=1137  protocol.js.map=1  responseMessage.d.ts=45  responseMessage.d.ts.map=1  responseMessage.js=19  responseMessage.js.map=1  stdio.d.ts=18  stdio.d.ts.map=1  stdio.js=40  stdio.js.map=1  toolNameValidation.d.ts=31  toolNameValidation.d.ts.map=1  toolNameValidation.js=92  toolNameValidation.js.map=1  transport.d.ts=99  transport.d.ts.map=1  transport.js=111  transport.js.map=1  uriTemplate.d.ts=25  uriTemplate.d.ts.map=1  uriTemplate.js=239  uriTemplate.js.map=1
node_modules/@modelcontextprotocol/sdk/dist/esm/validation/  ajv-provider.d.ts=53  ajv-provider.d.ts.map=1  ajv-provider.js=87  ajv-provider.js.map=1  cfworker-provider.d.ts=51  cfworker-provider.d.ts.map=1  cfworker-provider.js=65  cfworker-provider.js.map=1  index.d.ts=29  index.d.ts.map=1  index.js=29  index.js.map=1  types.d.ts=65  types.d.ts.map=1  types.js=2  types.js.map=1
node_modules/accepts/  HISTORY.md=250  LICENSE=23  README.md=140  index.js=238  package.json=47
node_modules/ajv/  .runkit_example.js=23  LICENSE=22  README.md=207  package.json=126
node_modules/ajv/dist/  2019.d.ts=19  2019.js=61  2019.js.map=1  2020.d.ts=19  2020.js=55  2020.js.map=1  ajv.d.ts=18  ajv.js=50  ajv.js.map=1  core.d.ts=174  core.js=618  core.js.map=1  jtd.d.ts=47  jtd.js=72  jtd.js.map=1
node_modules/ajv/dist/compile/codegen/  code.d.ts=40  code.js=156  code.js.map=1  index.d.ts=79  index.js=697  index.js.map=1  scope.d.ts=79  scope.js=143  scope.js.map=1
node_modules/ajv/dist/compile/  errors.d.ts=13  errors.js=123  errors.js.map=1  index.d.ts=80  index.js=242  index.js.map=1  names.d.ts=20  names.js=28  names.js.map=1  ref_error.d.ts=6  ref_error.js=12  ref_error.js.map=1  resolve.d.ts=12  resolve.js=155  resolve.js.map=1  rules.d.ts=28  rules.js=26  rules.js.map=1  util.d.ts=40  util.js=178  util.js.map=1
node_modules/ajv/dist/compile/jtd/  parse.d.ts=4  parse.js=350  parse.js.map=1  serialize.d.ts=4  serialize.js=236  serialize.js.map=1  types.d.ts=6  types.js=14  types.js.map=1
node_modules/ajv/dist/compile/validate/  applicability.d.ts=6  applicability.js=19  applicability.js.map=1  boolSchema.d.ts=4  boolSchema.js=50  boolSchema.js.map=1  dataType.d.ts=17  dataType.js=203  dataType.js.map=1  defaults.d.ts=2  defaults.js=35  defaults.js.map=1  index.d.ts=42  index.js=520  index.js.map=1  keyword.d.ts=8  keyword.js=124  keyword.js.map=1  subschema.d.ts=47  subschema.js=81  subschema.js.map=1
node_modules/ajv/dist/refs/  data.json=13  json-schema-draft-06.json=137  json-schema-draft-07.json=151  json-schema-secure.json=88  jtd-schema.d.ts=3  jtd-schema.js=118  jtd-schema.js.map=1
node_modules/ajv/dist/refs/json-schema-2019-09/  index.d.ts=2  index.js=28  index.js.map=1  schema.json=39
node_modules/ajv/dist/refs/json-schema-2019-09/meta/  applicator.json=53  content.json=17  core.json=57  format.json=14  meta-data.json=37  validation.json=90
node_modules/ajv/dist/refs/json-schema-2020-12/  index.d.ts=2  index.js=30  index.js.map=1  schema.json=55
node_modules/ajv/dist/refs/json-schema-2020-12/meta/  applicator.json=48  content.json=17  core.json=51  format-annotation.json=14  meta-data.json=37  unevaluated.json=15  validation.json=90
node_modules/ajv/dist/runtime/  equal.d.ts=6  equal.js=7  equal.js.map=1  parseJson.d.ts=18  parseJson.js=185  parseJson.js.map=1  quote.d.ts=5  quote.js=30  quote.js.map=1  re2.d.ts=6  re2.js=6  re2.js.map=1  timestamp.d.ts=5  timestamp.js=42  timestamp.js.map=1  ucs2length.d.ts=5  ucs2length.js=24  ucs2length.js.map=1  uri.d.ts=6  uri.js=6  uri.js.map=1  validation_error.d.ts=7  validation_error.js=11  validation_error.js.map=1
node_modules/ajv/dist/standalone/  index.d.ts=6  index.js=90  index.js.map=1  instance.d.ts=12  instance.js=35  instance.js.map=1
node_modules/ajv/dist/types/  index.d.ts=183  index.js=3  index.js.map=1  json-schema.d.ts=125  json-schema.js=3  json-schema.js.map=1  jtd-schema.d.ts=174  jtd-schema.js=3  jtd-schema.js.map=1
node_modules/ajv/dist/vocabularies/applicator/  additionalItems.d.ts=8  additionalItems.js=49  additionalItems.js.map=1  additionalProperties.d.ts=6  additionalProperties.js=106  additionalProperties.js.map=1  allOf.d.ts=3  allOf.js=23  allOf.js.map=1  anyOf.d.ts=4  anyOf.js=12  anyOf.js.map=1  contains.d.ts=7  contains.js=95  contains.js.map=1  dependencies.d.ts=21  dependencies.js=85  dependencies.js.map=1  dependentSchemas.d.ts=3  dependentSchemas.js=11  dependentSchemas.js.map=1  if.d.ts=6  if.js=66  if.js.map=1  index.d.ts=13  index.js=44  index.js.map=1  items.d.ts=5  items.js=52  items.js.map=1  items2020.d.ts=6  items2020.js=30  items2020.js.map=1  not.d.ts=4  not.js=26  not.js.map=1  oneOf.d.ts=6  oneOf.js=60  oneOf.js.map=1  patternProperties.d.ts=3  patternProperties.js=75  patternProperties.js.map=1  prefixItems.d.ts=3  prefixItems.js=12  prefixItems.js.map=1  properties.d.ts=3  properties.js=54  properties.js.map=1  propertyNames.d.ts=6  propertyNames.js=38  propertyNames.js.map=1  thenElse.d.ts=3  thenElse.js=13  thenElse.js.map=1
node_modules/ajv/dist/vocabularies/  code.d.ts=17  code.js=131  code.js.map=1  draft2020.d.ts=3  draft2020.js=23  draft2020.js.map=1  draft7.d.ts=3  draft7.js=17  draft7.js.map=1  errors.d.ts=9  errors.js=3  errors.js.map=1  metadata.d.ts=3  metadata.js=18  metadata.js.map=1  next.d.ts=3  next.js=8  next.js.map=1
node_modules/ajv/dist/vocabularies/core/  id.d.ts=3  id.js=10  id.js.map=1  index.d.ts=3  index.js=16  index.js.map=1  ref.d.ts=8  ref.js=122  ref.js.map=1
node_modules/ajv/dist/vocabularies/discriminator/  index.d.ts=5  index.js=104  index.js.map=1  types.d.ts=10  types.js=9  types.js.map=1
node_modules/ajv/dist/vocabularies/dynamic/  dynamicAnchor.d.ts=5  dynamicAnchor.js=30  dynamicAnchor.js.map=1  dynamicRef.d.ts=5  dynamicRef.js=51  dynamicRef.js.map=1  index.d.ts=3  index.js=9  index.js.map=1  recursiveAnchor.d.ts=3  recursiveAnchor.js=16  recursiveAnchor.js.map=1  recursiveRef.d.ts=3  recursiveRef.js=10  recursiveRef.js.map=1
node_modules/ajv/dist/vocabularies/format/  format.d.ts=8  format.js=92  format.js.map=1  index.d.ts=3  index.js=6  index.js.map=1
node_modules/ajv/dist/vocabularies/jtd/  discriminator.d.ts=6  discriminator.js=71  discriminator.js.map=1  elements.d.ts=5  elements.js=24  elements.js.map=1  enum.d.ts=6  enum.js=43  enum.js.map=1  error.d.ts=9  error.js=20  error.js.map=1  index.d.ts=10  index.js=29  index.js.map=1  metadata.d.ts=5  metadata.js=25  metadata.js.map=1  nullable.d.ts=4  nullable.js=22  nullable.js.map=1  optionalProperties.d.ts=3  optionalProperties.js=15  optionalProperties.js.map=1  properties.d.ts=22  properties.js=149  properties.js.map=1  ref.d.ts=4  ref.js=67  ref.js.map=1  type.d.ts=10  type.js=69  type.js.map=1  union.d.ts=3  union.js=12  union.js.map=1  values.d.ts=5  values.js=51  values.js.map=1
node_modules/ajv/dist/vocabularies/unevaluated/  index.d.ts=3  index.js=7  index.js.map=1  unevaluatedItems.d.ts=6  unevaluatedItems.js=40  unevaluatedItems.js.map=1  unevaluatedProperties.d.ts=6  unevaluatedProperties.js=65  unevaluatedProperties.js.map=1
node_modules/ajv/dist/vocabularies/validation/  const.d.ts=6  const.js=25  const.js.map=1  dependentRequired.d.ts=5  dependentRequired.js=12  dependentRequired.js.map=1  enum.d.ts=8  enum.js=48  enum.js.map=1  index.d.ts=16  index.js=33  index.js.map=1  limitContains.d.ts=3  limitContains.js=15  limitContains.js.map=1  limitItems.d.ts=3  limitItems.js=24  limitItems.js.map=1  limitLength.d.ts=3  limitLength.js=27  limitLength.js.map=1  limitNumber.d.ts=11  limitNumber.js=27  limitNumber.js.map=1  limitProperties.d.ts=3  limitProperties.js=24  limitProperties.js.map=1  multipleOf.d.ts=8  multipleOf.js=26  multipleOf.js.map=1  pattern.d.ts=8  pattern.js=33  pattern.js.map=1  required.d.ts=8  required.js=79  required.js.map=1  uniqueItems.d.ts=9  uniqueItems.js=64  uniqueItems.js.map=1
node_modules/ajv/lib/  2019.ts=81  2020.ts=75  ajv.ts=70  core.ts=892  jtd.ts=132
node_modules/ajv/lib/compile/codegen/  code.ts=169  index.ts=852  scope.ts=215
node_modules/ajv/lib/compile/  errors.ts=184  index.ts=324  names.ts=27  ref_error.ts=13  resolve.ts=149  rules.ts=50  util.ts=213
node_modules/ajv/lib/compile/jtd/  parse.ts=411  serialize.ts=277  types.ts=16
node_modules/ajv/lib/compile/validate/  applicability.ts=22  boolSchema.ts=47  dataType.ts=230  defaults.ts=32  index.ts=582  keyword.ts=171  subschema.ts=135
node_modules/ajv/lib/refs/  data.json=13  json-schema-draft-06.json=137  json-schema-draft-07.json=151  json-schema-secure.json=88  jtd-schema.ts=130
node_modules/ajv/lib/refs/json-schema-2019-09/  index.ts=28  schema.json=39
node_modules/ajv/lib/refs/json-schema-2019-09/meta/  applicator.json=53  content.json=17  core.json=57  format.json=14  meta-data.json=37  validation.json=90
node_modules/ajv/lib/refs/json-schema-2020-12/  index.ts=30  schema.json=55
node_modules/ajv/lib/refs/json-schema-2020-12/meta/  applicator.json=48  content.json=17  core.json=51  format-annotation.json=14  meta-data.json=37  unevaluated.json=15  validation.json=90
node_modules/ajv/lib/runtime/  equal.ts=7  parseJson.ts=177  quote.ts=31  re2.ts=6  timestamp.ts=46  ucs2length.ts=20  uri.ts=6  validation_error.ts=13
node_modules/ajv/lib/standalone/  index.ts=100  instance.ts=36
node_modules/ajv/lib/types/  index.ts=244  json-schema.ts=187  jtd-schema.ts=273
node_modules/ajv/lib/vocabularies/applicator/  additionalItems.ts=56  additionalProperties.ts=118  allOf.ts=22  anyOf.ts=14  contains.ts=109  dependencies.ts=112  dependentSchemas.ts=11  if.ts=80  index.ts=53  items.ts=59  items2020.ts=36  not.ts=38  oneOf.ts=82  patternProperties.ts=91  prefixItems.ts=12  properties.ts=57  propertyNames.ts=50  thenElse.ts=13
node_modules/ajv/lib/vocabularies/  code.ts=168  draft2020.ts=23  draft7.ts=17  errors.ts=18  metadata.ts=17  next.ts=8
node_modules/ajv/lib/vocabularies/core/  id.ts=10  index.ts=16  ref.ts=129
node_modules/ajv/lib/vocabularies/discriminator/  index.ts=113  types.ts=12
node_modules/ajv/lib/vocabularies/dynamic/  dynamicAnchor.ts=31  dynamicRef.ts=51  index.ts=9  recursiveAnchor.ts=14  recursiveRef.ts=10
node_modules/ajv/lib/vocabularies/format/  format.ts=120  index.ts=6
node_modules/ajv/lib/vocabularies/jtd/  discriminator.ts=89  elements.ts=32  enum.ts=45  error.ts=23  index.ts=37  metadata.ts=24  nullable.ts=21  optionalProperties.ts=15  properties.ts=184  ref.ts=76  type.ts=75  union.ts=12  values.ts=58
node_modules/ajv/lib/vocabularies/unevaluated/  index.ts=7  unevaluatedItems.ts=47  unevaluatedProperties.ts=85
node_modules/ajv/lib/vocabularies/validation/  const.ts=28  dependentRequired.ts=23  enum.ts=54  index.ts=49  limitContains.ts=16  limitItems.ts=26  limitLength.ts=30  limitNumber.ts=42  limitProperties.ts=26  multipleOf.ts=34  pattern.ts=39  required.ts=98  uniqueItems.ts=79
node_modules/ajv-formats/  LICENSE=21  README.md=125  package.json=74
node_modules/ajv-formats/dist/  formats.d.ts=9  formats.js=208  formats.js.map=1  index.d.ts=15  index.js=37  index.js.map=1  limit.d.ts=10  limit.js=69  limit.js.map=1
node_modules/ajv-formats/src/  formats.ts=269  index.ts=62  limit.ts=99
node_modules/body-parser/  LICENSE=23  README.md=513  index.js=55  package.json=60
node_modules/body-parser/lib/  read.js=264  utils.js=85
node_modules/body-parser/lib/types/  json.js=186  raw.js=42  text.js=36  urlencoded.js=138
node_modules/body-parser/node_modules/content-type/  LICENSE=22  README.md=71  package.json=52
node_modules/body-parser/node_modules/content-type/dist/  index.d.ts=46  index.js=176  index.js.map=1
node_modules/bytes/  History.md=97  LICENSE=23  Readme.md=152  index.js=170  package.json=42
node_modules/call-bind-apply-helpers/  .eslintrc=17  .nycrc=9  CHANGELOG.md=30  LICENSE=21  README.md=62  actualApply.d.ts=1  actualApply.js=10  applyBind.d.ts=19  applyBind.js=10  functionApply.d.ts=1  functionApply.js=4  functionCall.d.ts=1  functionCall.js=4  index.d.ts=64  index.js=15  package.json=85  reflectApply.d.ts=3  reflectApply.js=4  tsconfig.json=9
node_modules/call-bind-apply-helpers/.github/  FUNDING.yml=12
node_modules/call-bind-apply-helpers/test/  index.js=63
node_modules/call-bound/  .eslintrc=13  .nycrc=9  CHANGELOG.md=42  LICENSE=21  README.md=53  index.d.ts=94  index.js=19  package.json=99  tsconfig.json=10
node_modules/call-bound/.github/  FUNDING.yml=12
node_modules/call-bound/test/  index.js=61
node_modules/content-disposition/  LICENSE=22  README.md=211  package.json=52
node_modules/content-disposition/dist/  index.d.ts=72  index.js=388  index.js.map=1
node_modules/content-type/  HISTORY.md=29  LICENSE=22  README.md=94  index.js=225  package.json=42
node_modules/cookie/  LICENSE=24  README.md=317  SECURITY.md=25  index.js=335  package.json=44
node_modules/cookie-signature/  History.md=70  LICENSE=22  Readme.md=23  index.js=47  package.json=24
node_modules/cors/  LICENSE=22  README.md=277  package.json=42
node_modules/cors/lib/  index.js=238
node_modules/cross-spawn/  LICENSE=21  README.md=105  index.js=39  package.json=70
node_modules/cross-spawn/lib/  enoent.js=59  parse.js=119
node_modules/cross-spawn/lib/util/  escape.js=106  readShebang.js=29  resolveCommand.js=59
node_modules/debug/  LICENSE=20  README.md=481  package.json=64
node_modules/debug/src/  browser.js=272  common.js=292  index.js=10  node.js=263
node_modules/depd/  History.md=103  LICENSE=22  Readme.md=280  index.js=538  package.json=45
node_modules/depd/lib/browser/  index.js=77
node_modules/dunder-proto/  .eslintrc=5  .nycrc=13  CHANGELOG.md=24  LICENSE=21  README.md=54  get.d.ts=5  get.js=30  package.json=76  set.d.ts=5  set.js=35  tsconfig.json=9
node_modules/dunder-proto/.github/  FUNDING.yml=12
node_modules/dunder-proto/test/  get.js=34  index.js=4  set.js=50
node_modules/ee-first/  LICENSE=22  README.md=80  index.js=95  package.json=29
node_modules/encodeurl/  LICENSE=22  README.md=123  index.js=58  package.json=47
node_modules/es-define-property/  .eslintrc=13  .nycrc=9  CHANGELOG.md=29  LICENSE=21  README.md=49  index.d.ts=3  index.js=14  package.json=81  tsconfig.json=10
node_modules/es-define-property/.github/  FUNDING.yml=12
node_modules/es-define-property/test/  index.js=56
node_modules/es-errors/  .eslintrc=5  CHANGELOG.md=40  LICENSE=21  README.md=55  eval.d.ts=3  eval.js=4  index.d.ts=3  index.js=4  package.json=80  range.d.ts=3  range.js=4  ref.d.ts=3  ref.js=4  syntax.d.ts=3  syntax.js=4  tsconfig.json=49  type.d.ts=3  type.js=4  uri.d.ts=3  uri.js=4
node_modules/es-errors/.github/  FUNDING.yml=12
node_modules/es-errors/test/  index.js=19
node_modules/es-object-atoms/  .eslintrc=16  CHANGELOG.md=44  LICENSE=21  README.md=63  RequireObjectCoercible.d.ts=3  RequireObjectCoercible.js=11  ToObject.d.ts=7  ToObject.js=10  index.d.ts=3  index.js=4  isObject.d.ts=3  isObject.js=6  package.json=79  tsconfig.json=7
node_modules/es-object-atoms/.github/  FUNDING.yml=12
node_modules/es-object-atoms/test/  index.js=38
node_modules/esbuild/  LICENSE.md=21  README.md=3  install.js=300  package.json=74
node_modules/esbuild/bin/  esbuild=223
node_modules/esbuild/lib/  main.d.ts=720  main.js=2536
node_modules/escape-html/  LICENSE=24  Readme.md=43  index.js=78  package.json=24
node_modules/etag/  HISTORY.md=83  LICENSE=22  README.md=159  index.js=131  package.json=47
node_modules/eventsource/  LICENSE=22  README.md=167  package.json=130
node_modules/eventsource/dist/  index.cjs=273  index.cjs.map=1  index.d.cts=332  index.d.ts=332  index.js=273  index.js.map=1
node_modules/eventsource/src/  EventSource.ts=596  errors.ts=141  index.ts=3  types.ts=152
node_modules/eventsource-parser/  LICENSE=21  README.md=157  package.json=92  stream.js=2
node_modules/eventsource-parser/dist/  index.cjs=177  index.cjs.map=1  index.d.cts=169  index.d.ts=169  index.js=177  index.js.map=1  stream.cjs=29  stream.cjs.map=1  stream.d.cts=134  stream.d.ts=134  stream.js=30  stream.js.map=1
node_modules/eventsource-parser/src/  errors.ts=44  index.ts=8  parse.ts=439  stream.ts=107  types.ts=122
node_modules/express/  LICENSE=24  Readme.md=282  index.js=11  package.json=99
node_modules/express/lib/  application.js=631  express.js=81  request.js=527  response.js=1050  utils.js=271  view.js=205
node_modules/express/node_modules/content-type/  LICENSE=22  README.md=71  package.json=52
node_modules/express/node_modules/content-type/dist/  index.d.ts=46  index.js=176  index.js.map=1
node_modules/express-rate-limit/dist/  index.cjs=1145  index.d.cts=700  index.d.mts=700  index.d.ts=700  index.mjs=1103
node_modules/express-rate-limit/  license=21  package.json=116  readme.md=140  tsconfig.json=8
node_modules/fast-deep-equal/  LICENSE=21  README.md=96  index.d.ts=4  index.js=46  package.json=61  react.d.ts=2  react.js=53
node_modules/fast-deep-equal/es6/  index.d.ts=2  index.js=72  react.d.ts=2  react.js=79
node_modules/fast-uri/  .gitattributes=2  LICENSE=30  README.md=160  eslint.config.js=6  index.js=711  package.json=68  tsconfig.json=9
node_modules/fast-uri/.github/  dependabot.yml=13
node_modules/fast-uri/.github/workflows/  ci.yml=106  lock-threads.yml=19  package-manager-ci.yml=24  release.yml=35
node_modules/fast-uri/benchmark/  benchmark.mjs=159  equal.mjs=51  non-simple-domain.mjs=22  package.json=17  string-array-to-hex-stripped.mjs=24  ws-is-secure.mjs=65
node_modules/fast-uri/lib/  schemes.js=272  utils.js=799
node_modules/fast-uri/test/  ajv.test.js=43  component-safe-serialization.test.js=163  equal.test.js=145  host-delimiter-security.test.js=94  ipv6-canonical.test.js=34  ipv6-validation.test.js=124  malformed-percent.test.js=77  malformed-urn.test.js=61  parse.test.js=327  query-fragment-normalization.test.js=33  relative-normalization-security.test.js=156  reserved-path-normalization.test.js=137  resolve.test.js=87  rfc-3986.test.js=90  scheme-validation.test.js=163  security-normalization.test.js=178  security.test.js=431  serialize.test.js=151  uri-js-compatibility.test.js=33  uri-js.test.js=912  urn-full-input.test.js=29  util.test.js=38  websocket-query-preservation.test.js=24
node_modules/fast-uri/test/fixtures/  uri-js-parse.json=503  uri-js-serialize.json=120
node_modules/fast-uri/types/  index.d.ts=60  index.test-d.ts=17
node_modules/finalhandler/  HISTORY.md=239  LICENSE=22  README.md=150  index.js=293  package.json=47
node_modules/forwarded/  HISTORY.md=21  LICENSE=22  README.md=57  index.js=90  package.json=45
node_modules/fresh/  HISTORY.md=80  LICENSE=23  README.md=117  index.js=136  package.json=46
node_modules/fsevents/  LICENSE=22  README.md=89  fsevents.d.ts=46  fsevents.js=83  fsevents.node=163626B  package.json=62
node_modules/function-bind/  .eslintrc=21  .nycrc=13  CHANGELOG.md=136  LICENSE=20  README.md=46  implementation.js=84  index.js=5  package.json=87
node_modules/function-bind/.github/  FUNDING.yml=12  SECURITY.md=3
node_modules/function-bind/test/  .eslintrc=9  index.js=252
node_modules/get-intrinsic/  .eslintrc=42  .nycrc=9  CHANGELOG.md=186  LICENSE=21  README.md=71  index.js=378  package.json=97
node_modules/get-intrinsic/.github/  FUNDING.yml=12
node_modules/get-intrinsic/test/  GetIntrinsic.js=274
node_modules/get-proto/  .eslintrc=10  .nycrc=9  CHANGELOG.md=21  LICENSE=21  Object.getPrototypeOf.d.ts=5  Object.getPrototypeOf.js=6  README.md=50  Reflect.getPrototypeOf.d.ts=3  Reflect.getPrototypeOf.js=4  index.d.ts=5  index.js=27  package.json=81  tsconfig.json=9
node_modules/get-proto/.github/  FUNDING.yml=12
node_modules/get-proto/test/  index.js=68
node_modules/gopd/  .eslintrc=16  CHANGELOG.md=45  LICENSE=21  README.md=40  gOPD.d.ts=1  gOPD.js=4  index.d.ts=5  index.js=15  package.json=77  tsconfig.json=9
node_modules/gopd/.github/  FUNDING.yml=12
node_modules/gopd/test/  index.js=36
node_modules/has-symbols/  .eslintrc=11  .nycrc=9  CHANGELOG.md=91  LICENSE=21  README.md=46  index.d.ts=3  index.js=14  package.json=111  shams.d.ts=3  shams.js=45  tsconfig.json=10
node_modules/has-symbols/.github/  FUNDING.yml=12
node_modules/has-symbols/test/  index.js=22  tests.js=58
node_modules/has-symbols/test/shams/  core-js.js=29  get-own-property-symbols.js=29
node_modules/hasown/.github/  FUNDING.yml=12
node_modules/hasown/  .nycrc=13  CHANGELOG.md=58  LICENSE=21  README.md=40  eslint.config.mjs=6  index.d.ts=3  index.js=8  package.json=91  tsconfig.json=6
node_modules/hono/  LICENSE=21  README.md=84  package.json=714
node_modules/hono/dist/_virtual/_rolldown/  runtime.js=13
node_modules/hono/dist/adapter/aws-lambda/  conninfo.js=43  handler.js=345  index.js=3  types.js=1
node_modules/hono/dist/adapter/bun/  conninfo.js=22  index.js=6  serve-static.js=30  server.js=11  ssg.js=27  websocket.js=81
node_modules/hono/dist/adapter/cloudflare-pages/  conninfo.js=24  handler.js=64  index.js=3
node_modules/hono/dist/adapter/cloudflare-workers/  conninfo.js=7  index.js=4  serve-static-module.js=7  serve-static.js=28  utils.js=22  websocket.js=33
node_modules/hono/dist/adapter/deno/  conninfo.js=17  deno.d.js=1  index.js=5  serve-static.js=35  ssg.js=29  websocket.js=32
node_modules/hono/dist/adapter/lambda-edge/  conninfo.js=7  handler.js=119  index.js=3
node_modules/hono/dist/adapter/netlify/  conninfo.js=24  handler.js=11  index.js=3  mod.js=3
node_modules/hono/dist/adapter/service-worker/  handler.js=16  index.js=25  types.js=1
node_modules/hono/dist/adapter/vercel/  conninfo.js=7  handler.js=9  index.js=3
node_modules/hono/dist/cjs/_virtual/_rolldown/  runtime.js=33
node_modules/hono/dist/cjs/adapter/aws-lambda/  conninfo.js=44  handler.js=355  index.js=7  types.js=0
node_modules/hono/dist/cjs/adapter/bun/  conninfo.js=23  index.js=14  serve-static.js=31  server.js=12  ssg.js=29  websocket.js=85
node_modules/hono/dist/cjs/adapter/cloudflare-pages/  conninfo.js=25  handler.js=67  index.js=7
node_modules/hono/dist/cjs/adapter/cloudflare-workers/  conninfo.js=8  index.js=7  serve-static-module.js=8  serve-static.js=29  utils.js=23  websocket.js=34
node_modules/hono/dist/cjs/adapter/deno/  conninfo.js=18  deno.d.js=0  index.js=10  serve-static.js=36  ssg.js=31  websocket.js=33
node_modules/hono/dist/cjs/adapter/lambda-edge/  conninfo.js=8  handler.js=124  index.js=5
node_modules/hono/dist/cjs/adapter/netlify/  conninfo.js=25  handler.js=12  index.js=5  mod.js=5
node_modules/hono/dist/cjs/adapter/service-worker/  handler.js=17  index.js=27  types.js=0
node_modules/hono/dist/cjs/adapter/vercel/  conninfo.js=8  handler.js=10  index.js=5
node_modules/hono/dist/cjs/client/  client.js=145  fetch-result-please.js=67  index.js=7  types.js=0  utils.js=74
node_modules/hono/dist/cjs/  compose.js=51  context.js=383  hono-base.js=350  hono.js=28  http-exception.js=56  index.js=22  package.json=3  request.js=337  router.js=40  types.js=5
node_modules/hono/dist/cjs/helper/accepts/  accepts.js=60  index.js=3
node_modules/hono/dist/cjs/helper/adapter/  index.js=41
node_modules/hono/dist/cjs/helper/conninfo/  index.js=0  types.js=0
node_modules/hono/dist/cjs/helper/cookie/  index.js=89
node_modules/hono/dist/cjs/helper/css/  common.js=197  index.js=142
node_modules/hono/dist/cjs/helper/dev/  index.js=53
node_modules/hono/dist/cjs/helper/factory/  index.js=33
node_modules/hono/dist/cjs/helper/html/  index.js=34
node_modules/hono/dist/cjs/helper/proxy/  index.js=124
node_modules/hono/dist/cjs/helper/route/  index.js=130
node_modules/hono/dist/cjs/helper/ssg/  index.js=19  middleware.js=65  plugins.js=68  ssg.js=222  utils.js=70
node_modules/hono/dist/cjs/helper/streaming/  index.js=8  sse.js=63  stream.js=26  text.js=12  utils.js=16
node_modules/hono/dist/cjs/helper/testing/  index.js=18
node_modules/hono/dist/cjs/helper/websocket/  index.js=56
node_modules/hono/dist/cjs/jsx/  base.js=285  children.js=19  components.js=147  constants.js=17  context.js=183  index.js=89  intrinsic-elements.js=0  jsx-dev-runtime.js=16  jsx-runtime.js=33  streaming.js=135  types.js=0  utils.js=116
node_modules/hono/dist/cjs/jsx/dom/  client.js=56  components.js=26  context.js=43  css.js=153  index.js=122  jsx-dev-runtime.js=17  jsx-runtime.js=5  render.js=531  server.js=44  utils.js=9
node_modules/hono/dist/cjs/jsx/dom/hooks/  index.js=95
node_modules/hono/dist/cjs/jsx/dom/intrinsic-element/  components.js=309
node_modules/hono/dist/cjs/jsx/hooks/  index.js=280
node_modules/hono/dist/cjs/jsx/intrinsic-element/  common.js=27  components.js=138
node_modules/hono/dist/cjs/middleware/basic-auth/  index.js=102
node_modules/hono/dist/cjs/middleware/bearer-auth/  index.js=105
node_modules/hono/dist/cjs/middleware/body-limit/  index.js=68
node_modules/hono/dist/cjs/middleware/cache/  index.js=173
node_modules/hono/dist/cjs/middleware/combine/  index.js=145
node_modules/hono/dist/cjs/middleware/compress/  index.js=81
node_modules/hono/dist/cjs/middleware/context-storage/  index.js=55
node_modules/hono/dist/cjs/middleware/cors/  index.js=109
node_modules/hono/dist/cjs/middleware/csrf/  index.js=106
node_modules/hono/dist/cjs/middleware/etag/  digest.js=62  index.js=81
node_modules/hono/dist/cjs/middleware/ip-restriction/  index.js=168
node_modules/hono/dist/cjs/middleware/jsx-renderer/  index.js=104
node_modules/hono/dist/cjs/middleware/jwk/  index.js=3  jwk.js=122
node_modules/hono/dist/cjs/middleware/jwt/  index.js=9  jwt.js=124
node_modules/hono/dist/cjs/middleware/language/  index.js=7  language.js=208
node_modules/hono/dist/cjs/middleware/logger/  index.js=51
node_modules/hono/dist/cjs/middleware/method-not-allowed/  index.js=84
node_modules/hono/dist/cjs/middleware/method-override/  index.js=128
node_modules/hono/dist/cjs/middleware/mount/  index.js=72
node_modules/hono/dist/cjs/middleware/powered-by/  index.js=25
node_modules/hono/dist/cjs/middleware/pretty-json/  index.js=42
node_modules/hono/dist/cjs/middleware/request-id/  index.js=3  request-id.js=35
node_modules/hono/dist/cjs/middleware/secure-headers/  index.js=4  permissions-policy.js=0  secure-headers.js=169
node_modules/hono/dist/cjs/middleware/serve-static/  index.js=64  path.js=17
node_modules/hono/dist/cjs/middleware/timeout/  index.js=42
node_modules/hono/dist/cjs/middleware/timing/  index.js=7  timing.js=190
node_modules/hono/dist/cjs/middleware/trailing-slash/  index.js=89
node_modules/hono/dist/cjs/preset/  quick.js=19  tiny.js=16
node_modules/hono/dist/cjs/request/  constants.js=5
node_modules/hono/dist/cjs/router/linear-router/  index.js=3  router.js=97
node_modules/hono/dist/cjs/router/pattern-router/  index.js=3  router.js=42
node_modules/hono/dist/cjs/router/reg-exp-router/  index.js=7  matcher.js=21  node.js=98  prepared-router.js=97  router.js=90  trie.js=84
node_modules/hono/dist/cjs/router/smart-router/  index.js=3  router.js=50
node_modules/hono/dist/cjs/router/trie-router/  index.js=3  node.js=137  router.js=16
node_modules/hono/dist/cjs/router/  utils.js=5
node_modules/hono/dist/cjs/utils/  accept.js=194  basic-auth.js=21  body.js=98  buffer.js=55  color.js=39  compress.js=12  concurrent.js=31  constants.js=8  cookie.js=129  crypto.js=38  encode.js=37  filepath.js=27  handler.js=14  headers.js=0  html.js=114  http-status.js=0  ipaddr.js=247  mime.js=81  mount.js=59  stream.js=89  types.js=0  url.js=231
node_modules/hono/dist/cjs/utils/jwt/  index.js=15  jwa.js=25  jws.js=135  jwt.js=139  types.js=124  utf8.js=11
node_modules/hono/dist/cjs/validator/  index.js=3  utils.js=0  validator.js=66
node_modules/hono/dist/client/  client.js=144  fetch-result-please.js=65  index.js=4  types.js=1  utils.js=66
node_modules/hono/dist/  compose.js=50  context.js=381  hono-base.js=349  hono.js=27  http-exception.js=55  index.js=20  request.js=335  router.js=35  types.js=4
node_modules/hono/dist/helper/accepts/  accepts.js=58  index.js=2
node_modules/hono/dist/helper/adapter/  index.js=37
node_modules/hono/dist/helper/conninfo/  index.js=1  types.js=1
node_modules/hono/dist/helper/cookie/  index.js=82
node_modules/hono/dist/helper/css/  common.js=181  index.js=135
node_modules/hono/dist/helper/dev/  index.js=50
node_modules/hono/dist/helper/factory/  index.js=30
node_modules/hono/dist/helper/html/  index.js=32
node_modules/hono/dist/helper/proxy/  index.js=123
node_modules/hono/dist/helper/route/  index.js=126
node_modules/hono/dist/helper/ssg/  index.js=4  middleware.js=58  plugins.js=66  ssg.js=214  utils.js=65
node_modules/hono/dist/helper/streaming/  index.js=4  sse.js=61  stream.js=25  text.js=11  utils.js=10
node_modules/hono/dist/helper/testing/  index.js=17
node_modules/hono/dist/helper/websocket/  index.js=53
node_modules/hono/dist/jsx/  base.js=268  children.js=17  components.js=145  constants.js=10  context.js=178  index.js=50  intrinsic-elements.js=1  jsx-dev-runtime.js=14  jsx-runtime.js=27  streaming.js=132  types.js=1  utils.js=112
node_modules/hono/dist/jsx/dom/  client.js=50  components.js=24  context.js=41  css.js=145  index.js=79  jsx-dev-runtime.js=15  jsx-runtime.js=2  render.js=522  server.js=37  utils.js=8
node_modules/hono/dist/jsx/dom/hooks/  index.js=90
node_modules/hono/dist/jsx/dom/intrinsic-element/  components.js=293
node_modules/hono/dist/jsx/hooks/  index.js=259
node_modules/hono/dist/jsx/intrinsic-element/  common.js=22  components.js=124
node_modules/hono/dist/middleware/basic-auth/  index.js=101
node_modules/hono/dist/middleware/bearer-auth/  index.js=104
node_modules/hono/dist/middleware/body-limit/  index.js=67
node_modules/hono/dist/middleware/cache/  index.js=172
node_modules/hono/dist/middleware/combine/  index.js=142
node_modules/hono/dist/middleware/compress/  index.js=79
node_modules/hono/dist/middleware/context-storage/  index.js=53
node_modules/hono/dist/middleware/cors/  index.js=108
node_modules/hono/dist/middleware/csrf/  index.js=105
node_modules/hono/dist/middleware/etag/  digest.js=61  index.js=79
node_modules/hono/dist/middleware/ip-restriction/  index.js=167
node_modules/hono/dist/middleware/jsx-renderer/  index.js=101
node_modules/hono/dist/middleware/jwk/  index.js=2  jwk.js=121
node_modules/hono/dist/middleware/jwt/  index.js=3  jwt.js=119
node_modules/hono/dist/middleware/language/  index.js=2  language.js=198
node_modules/hono/dist/middleware/logger/  index.js=50
node_modules/hono/dist/middleware/method-not-allowed/  index.js=83
node_modules/hono/dist/middleware/method-override/  index.js=127
node_modules/hono/dist/middleware/mount/  index.js=71
node_modules/hono/dist/middleware/powered-by/  index.js=24
node_modules/hono/dist/middleware/pretty-json/  index.js=41
node_modules/hono/dist/middleware/request-id/  index.js=2  request-id.js=34
node_modules/hono/dist/middleware/secure-headers/  index.js=2  permissions-policy.js=1  secure-headers.js=167
node_modules/hono/dist/middleware/serve-static/  index.js=63  path.js=16
node_modules/hono/dist/middleware/timeout/  index.js=42
node_modules/hono/dist/middleware/timing/  index.js=2  timing.js=185
node_modules/hono/dist/middleware/trailing-slash/  index.js=87
node_modules/hono/dist/preset/  quick.js=18  tiny.js=15
node_modules/hono/dist/request/  constants.js=4
node_modules/hono/dist/router/linear-router/  index.js=2  router.js=96
node_modules/hono/dist/router/pattern-router/  index.js=2  router.js=41
node_modules/hono/dist/router/reg-exp-router/  index.js=3  matcher.js=19  node.js=93  prepared-router.js=94  router.js=89  trie.js=83
node_modules/hono/dist/router/smart-router/  index.js=2  router.js=49
node_modules/hono/dist/router/trie-router/  index.js=2  node.js=136  router.js=15
node_modules/hono/dist/router/  utils.js=4
node_modules/hono/dist/types/adapter/aws-lambda/  conninfo.d.ts=30  handler.d.ts=227  index.d.ts=4  types.d.ts=183
node_modules/hono/dist/types/adapter/bun/  conninfo.d.ts=10  index.d.ts=6  serve-static.d.ts=8  server.d.ts=11  ssg.d.ts=17  websocket.d.ts=54
node_modules/hono/dist/types/adapter/cloudflare-pages/  conninfo.d.ts=24  handler.d.ts=45  index.d.ts=3
node_modules/hono/dist/types/adapter/cloudflare-workers/  conninfo.d.ts=7  index.d.ts=4  serve-static-module.d.ts=7  serve-static.d.ts=21  utils.d.ts=13  websocket.d.ts=7
node_modules/hono/dist/types/adapter/deno/  conninfo.d.ts=10  deno.d.ts=1  index.d.ts=5  serve-static.d.ts=8  ssg.d.ts=17  websocket.d.ts=7
node_modules/hono/dist/types/adapter/lambda-edge/  conninfo.d.ts=7  handler.d.ts=113  index.d.ts=3
node_modules/hono/dist/types/adapter/netlify/  conninfo.d.ts=24  handler.d.ts=7  index.d.ts=3  mod.d.ts=3
node_modules/hono/dist/types/adapter/service-worker/  handler.d.ts=18  index.d.ts=26  types.d.ts=17
node_modules/hono/dist/types/adapter/vercel/  conninfo.d.ts=7  handler.d.ts=7  index.d.ts=3
node_modules/hono/dist/types/client/  client.d.ts=6  fetch-result-please.d.ts=37  index.d.ts=5  types.d.ts=204  utils.d.ts=20
node_modules/hono/dist/types/  compose.d.ts=16  context.d.ts=459  hono-base.d.ts=235  hono.d.ts=20  http-exception.d.ts=57  index.d.ts=6  package.json=3  request.d.ts=326  router.d.ts=98  types.d.ts=214
node_modules/hono/dist/types/helper/accepts/  accepts.d.ts=37  index.d.ts=2
node_modules/hono/dist/types/helper/adapter/  index.d.ts=10
node_modules/hono/dist/types/helper/conninfo/  index.d.ts=2  types.d.ts=38
node_modules/hono/dist/types/helper/cookie/  index.d.ts=22
node_modules/hono/dist/types/helper/css/  common.d.ts=61  index.d.ts=78
node_modules/hono/dist/types/helper/dev/  index.d.ts=18
node_modules/hono/dist/types/helper/factory/  index.d.ts=35
node_modules/hono/dist/types/helper/html/  index.d.ts=5
node_modules/hono/dist/types/helper/proxy/  index.d.ts=70
node_modules/hono/dist/types/helper/route/  index.d.ts=77
node_modules/hono/dist/types/helper/ssg/  index.d.ts=4  middleware.d.ts=46  plugins.d.ts=29  ssg.d.ts=98  utils.d.ts=18
node_modules/hono/dist/types/helper/streaming/  index.d.ts=4  sse.d.ts=15  stream.d.ts=5  text.d.ts=5  utils.d.ts=3
node_modules/hono/dist/types/helper/testing/  index.d.ts=11
node_modules/hono/dist/types/helper/websocket/  index.d.ts=76
node_modules/hono/dist/types/jsx/  base.d.ts=66  children.d.ts=11  components.d.ts=18  constants.d.ts=9  context.d.ts=54  index.d.ts=73  intrinsic-elements.d.ts=722  jsx-dev-runtime.d.ts=5  jsx-runtime.d.ts=10  streaming.d.ts=36  types.d.ts=34  utils.d.ts=6
node_modules/hono/dist/types/jsx/dom/  client.d.ts=30  components.d.ts=13  context.d.ts=5  css.d.ts=80  index.d.ts=84  jsx-dev-runtime.d.ts=6  jsx-runtime.d.ts=3  render.d.ts=55  server.d.ts=108  utils.d.ts=3
node_modules/hono/dist/types/jsx/dom/hooks/  index.d.ts=40
node_modules/hono/dist/types/jsx/dom/intrinsic-element/  components.d.ts=20
node_modules/hono/dist/types/jsx/hooks/  index.d.ts=47
node_modules/hono/dist/types/jsx/intrinsic-element/  common.d.ts=8  components.d.ts=16
node_modules/hono/dist/types/middleware/basic-auth/  index.d.ts=74
node_modules/hono/dist/types/middleware/bearer-auth/  index.d.ts=91
node_modules/hono/dist/types/middleware/body-limit/  index.d.ts=43
node_modules/hono/dist/types/middleware/cache/  index.d.ts=43
node_modules/hono/dist/types/middleware/combine/  index.d.ts=85
node_modules/hono/dist/types/middleware/compress/  index.d.ts=39
node_modules/hono/dist/types/middleware/context-storage/  index.d.ts=38
node_modules/hono/dist/types/middleware/cors/  index.d.ts=53
node_modules/hono/dist/types/middleware/csrf/  index.d.ts=76
node_modules/hono/dist/types/middleware/etag/  digest.d.ts=3  index.d.ts=40
node_modules/hono/dist/types/middleware/ip-restriction/  index.d.ts=66
node_modules/hono/dist/types/middleware/jsx-renderer/  index.d.ts=77
node_modules/hono/dist/types/middleware/jwk/  index.d.ts=2  jwk.d.ts=53
node_modules/hono/dist/types/middleware/jwt/  index.d.ts=9  jwt.d.ts=67
node_modules/hono/dist/types/middleware/language/  index.d.ts=8  language.d.ts=118
node_modules/hono/dist/types/middleware/logger/  index.d.ts=22
node_modules/hono/dist/types/middleware/method-not-allowed/  index.d.ts=47
node_modules/hono/dist/types/middleware/method-override/  index.d.ts=46
node_modules/hono/dist/types/middleware/mount/  index.d.ts=48
node_modules/hono/dist/types/middleware/powered-by/  index.d.ts=27
node_modules/hono/dist/types/middleware/pretty-json/  index.d.ts=40
node_modules/hono/dist/types/middleware/request-id/  index.d.ts=8  request-id.d.ts=35
node_modules/hono/dist/types/middleware/secure-headers/  index.d.ts=8  permissions-policy.d.ts=16  secure-headers.d.ts=109
node_modules/hono/dist/types/middleware/serve-static/  index.d.ts=31  path.d.ts=7
node_modules/hono/dist/types/middleware/timeout/  index.d.ts=29
node_modules/hono/dist/types/middleware/timing/  index.d.ts=8  timing.d.ts=126
node_modules/hono/dist/types/middleware/trailing-slash/  index.d.ts=92
node_modules/hono/dist/types/preset/  quick.d.ts=7  tiny.d.ts=7
node_modules/hono/dist/types/request/  constants.d.ts=3
node_modules/hono/dist/types/router/linear-router/  index.d.ts=2  router.d.ts=9
node_modules/hono/dist/types/router/pattern-router/  index.d.ts=2  router.d.ts=9
node_modules/hono/dist/types/router/reg-exp-router/  index.d.ts=3  matcher.d.ts=9  node.d.ts=15  prepared-router.d.ts=18  router.d.ts=12  trie.d.ts=10
node_modules/hono/dist/types/router/smart-router/  index.d.ts=2  router.d.ts=13
node_modules/hono/dist/types/router/trie-router/  index.d.ts=2  node.d.ts=8  router.d.ts=9
node_modules/hono/dist/types/router/  utils.d.ts=3
node_modules/hono/dist/types/utils/  accept.d.ts=8  basic-auth.d.ts=7  body.d.ts=75  buffer.d.ts=19  color.d.ts=23  compress.d.ts=10  concurrent.d.ts=13  constants.d.ts=6  cookie.d.ts=42  crypto.d.ts=13  encode.d.ts=10  filepath.d.ts=14  handler.d.ts=8  headers.d.ts=10  html.d.ts=46  http-status.d.ts=34  ipaddr.d.ts=54  mime.d.ts=73  mount.d.ts=4  stream.d.ts=33  types.d.ts=79  url.d.ts=46
node_modules/hono/dist/types/utils/jwt/  index.d.ts=24  jwa.d.ts=25  jws.d.ts=9  jwt.d.ts=42  types.d.ts=89  utf8.d.ts=8
node_modules/hono/dist/types/validator/  index.d.ts=3  utils.d.ts=27  validator.d.ts=18
node_modules/hono/dist/utils/  accept.js=193  basic-auth.js=20  body.js=97  buffer.js=51  color.js=37  compress.js=11  concurrent.js=30  constants.js=7  cookie.js=125  crypto.js=34  encode.js=33  filepath.js=25  handler.js=12  headers.js=1  html.js=108  http-status.js=1  ipaddr.js=238  mime.js=78  mount.js=58  stream.js=88  types.js=1  url.js=217
node_modules/hono/dist/utils/jwt/  index.js=14  jwa.js=24  jws.js=133  jwt.js=133  types.js=108  utf8.js=9
node_modules/hono/dist/validator/  index.js=2  utils.js=1  validator.js=65
node_modules/http-errors/  HISTORY.md=186  LICENSE=23  README.md=169  index.js=290  package.json=54
node_modules/iconv-lite/  LICENSE=21  README.md=138  package.json=70
node_modules/iconv-lite/encodings/  dbcs-codec.js=532  dbcs-data.js=185  index.js=23  internal.js=218  sbcs-codec.js=75  sbcs-data-generated.js=473  sbcs-data.js=180  utf16.js=187  utf32.js=314  utf7.js=283
node_modules/iconv-lite/encodings/tables/  big5-added.json=122  cp936.json=264  cp949.json=273  cp950.json=177  eucjp.json=182  gb18030-ranges.json=1  gbk-added.json=56  shiftjis.json=125
node_modules/iconv-lite/lib/  bom-handling.js=48  index.d.ts=129  index.js=182  streams.js=105
node_modules/iconv-lite/lib/helpers/  merge-exports.js=13
node_modules/iconv-lite/types/  encodings.d.ts=425
node_modules/inherits/  LICENSE=16  README.md=42  inherits.js=9  inherits_browser.js=27  package.json=29
node_modules/ip-address/  LICENSE=19  README.md=308  package.json=91
node_modules/ip-address/dist/  address-error.d.ts=15  address-error.js=12  address-error.js.map=1  common.d.ts=74  common.js=154  common.js.map=1  ip-address.d.ts=7  ip-address.js=35  ip-address.js.map=1  ipv4.d.ts=347  ipv4.js=602  ipv4.js.map=1  ipv6.d.ts=636  ipv6.js=1463  ipv6.js.map=1
node_modules/ip-address/dist/v4/  constants.d.ts=16  constants.js=51  constants.js.map=1
node_modules/ip-address/dist/v6/  constants.d.ts=61  constants.js=132  constants.js.map=1  helpers.d.ts=18  helpers.js=54  helpers.js.map=1  regular-expressions.d.ts=5  regular-expressions.js=95  regular-expressions.js.map=1
node_modules/ipaddr.js/  LICENSE=19  README.md=233  ipaddr.min.js=1  package.json=35
node_modules/ipaddr.js/lib/  ipaddr.js=673  ipaddr.js.d.ts=68
node_modules/is-promise/  LICENSE=19  index.d.ts=2  index.js=6  index.mjs=3  package.json=30  readme.md=33
node_modules/isexe/  .npmignore=2  LICENSE=15  README.md=51  index.js=57  mode.js=41  package.json=31  windows.js=42
node_modules/isexe/test/  basic.js=221
node_modules/jose/  LICENSE.md=21  README.md=152  package.json=134
node_modules/jose/dist/types/  index.d.ts=55  types.d.ts=802
node_modules/jose/dist/types/jwe/compact/  decrypt.d.ts=25  encrypt.d.ts=40
node_modules/jose/dist/types/jwe/flattened/  decrypt.d.ts=25  encrypt.d.ts=46
node_modules/jose/dist/types/jwe/general/  decrypt.d.ts=29  encrypt.d.ts=51
node_modules/jose/dist/types/jwk/  embedded.d.ts=10  thumbprint.d.ts=15
node_modules/jose/dist/types/jwks/  local.d.ts=17  remote.d.ts=94
node_modules/jose/dist/types/jws/compact/  sign.d.ts=21  verify.d.ts=25
node_modules/jose/dist/types/jws/flattened/  sign.d.ts=23  verify.d.ts=26
node_modules/jose/dist/types/jws/general/  sign.d.ts=41  verify.d.ts=31
node_modules/jose/dist/types/jwt/  decrypt.d.ts=38  encrypt.d.ts=57  sign.d.ts=21  unsecured.d.ts=21  verify.d.ts=36
node_modules/jose/dist/types/key/  export.d.ts=19  generate_key_pair.d.ts=33  generate_secret.d.ts=30  import.d.ts=94
node_modules/jose/dist/types/util/  base64url.d.ts=16  decode_jwt.d.ts=9  decode_protected_header.d.ts=10  errors.d.ts=182
node_modules/jose/dist/webapi/  index.js=72
node_modules/jose/dist/webapi/jwe/compact/  decrypt.js=7  encrypt.js=26
node_modules/jose/dist/webapi/jwe/flattened/  decrypt.js=15  encrypt.js=35
node_modules/jose/dist/webapi/jwe/general/  decrypt.js=41  encrypt.js=105
node_modules/jose/dist/webapi/jwk/  embedded.js=30  thumbprint.js=62
node_modules/jose/dist/webapi/jwks/  local.js=60  remote.js=103
node_modules/jose/dist/webapi/jws/compact/  sign.js=20  verify.js=8
node_modules/jose/dist/webapi/jws/flattened/  sign.js=23  verify.js=12
node_modules/jose/dist/webapi/jws/general/  sign.js=58  verify.js=42
node_modules/jose/dist/webapi/jwt/  decrypt.js=13  encrypt.js=42  sign.js=19  unsecured.js=34  verify.js=13
node_modules/jose/dist/webapi/key/  export.js=35  generate_key_pair.js=35  generate_secret.js=36  import.js=76
node_modules/jose/dist/webapi/lib/  asn1.js=138  buffer_utils.js=74  content_encryption.js=90  deflate.js=41  jwe_algorithms.js=117  jwe_decrypt.js=190  jwe_encrypt.js=75  jws_algorithms.js=77  jws_sign.js=46  jws_verify.js=89  jwt_claims_set.js=156  key.js=157  key_algorithm.js=15  key_descriptor.js=9  key_management.js=195  validate.js=122
node_modules/jose/dist/webapi/util/  base64url.js=16  decode_jwt.js=33  decode_protected_header.js=19  errors.js=109
node_modules/json-schema-traverse/  .eslintrc.yml=27  LICENSE=21  README.md=95  index.d.ts=40  index.js=93  package.json=43
node_modules/json-schema-traverse/.github/  FUNDING.yml=2
node_modules/json-schema-traverse/.github/workflows/  build.yml=28  publish.yml=27
node_modules/json-schema-traverse/spec/  .eslintrc.yml=6  index.spec.js=171
node_modules/json-schema-traverse/spec/fixtures/  schema.js=125
node_modules/json-schema-typed/  LICENSE.md=57  README.md=108  draft_07.d.ts=882  draft_07.js=328  draft_2019_09.d.ts=1247  draft_2019_09.js=349  draft_2020_12.d.ts=1239  draft_2020_12.js=352  package.json=44
node_modules/math-intrinsics/  .eslintrc=16  CHANGELOG.md=24  LICENSE=21  README.md=50  abs.d.ts=1  abs.js=4  floor.d.ts=1  floor.js=4  isFinite.d.ts=3  isFinite.js=12  isInteger.d.ts=3  isInteger.js=16  isNaN.d.ts=1  isNaN.js=6  isNegativeZero.d.ts=3  isNegativeZero.js=6  max.d.ts=1  max.js=4  min.d.ts=1  min.js=4  mod.d.ts=3  mod.js=9  package.json=86  pow.d.ts=1  pow.js=4  round.d.ts=1  round.js=4  sign.d.ts=3  sign.js=11  tsconfig.json=3
node_modules/math-intrinsics/.github/  FUNDING.yml=12
node_modules/math-intrinsics/constants/  maxArrayLength.d.ts=3  maxArrayLength.js=4  maxSafeInteger.d.ts=3  maxSafeInteger.js=5  maxValue.d.ts=3  maxValue.js=5
node_modules/math-intrinsics/test/  index.js=192
node_modules/media-typer/  HISTORY.md=50  LICENSE=22  README.md=94  index.js=135  package.json=37
node_modules/merge-descriptors/  index.d.ts=11  index.js=26  license=11  package.json=50  readme.md=55
node_modules/mime-db/  HISTORY.md=541  LICENSE=23  README.md=109  db.json=9342  index.js=12  package.json=56
node_modules/mime-types/  HISTORY.md=428  LICENSE=23  README.md=126  index.js=211  mimeScore.js=57  package.json=49
node_modules/ms/  index.js=162  license.md=21  package.json=38  readme.md=59
node_modules/negotiator/  LICENSE=24  README.md=212  index.js=83  package.json=49
node_modules/negotiator/lib/  accept.js=54  charset.js=145  encoding.js=184  language.js=158  mediaType.js=176
node_modules/negotiator/node_modules/content-type/  LICENSE=22  README.md=71  package.json=52
node_modules/negotiator/node_modules/content-type/dist/  index.d.ts=46  index.js=176  index.js.map=1
node_modules/object-assign/  index.js=90  license=21  package.json=42  readme.md=61
node_modules/object-inspect/.github/  FUNDING.yml=12
node_modules/object-inspect/  CHANGELOG.md=455  LICENSE=21  index.js=846  package-support.json=20  package.json=114  readme.markdown=87  stringWidth.js=68  stringWidthRanges.js=38  util.inspect.js=1
node_modules/on-finished/  LICENSE=23  README.md=162  index.js=246  package.json=43
node_modules/once/  LICENSE=15  README.md=79  once.js=42  package.json=33
node_modules/parseurl/  HISTORY.md=58  LICENSE=24  README.md=133  index.js=158  package.json=40
node_modules/path-key/  index.d.ts=40  index.js=16  license=9  package.json=39  readme.md=61
node_modules/path-to-regexp/  LICENSE=21  Readme.md=224  package.json=64
node_modules/path-to-regexp/dist/  index.d.ts=147  index.js=431  index.js.map=1
node_modules/pkce-challenge/  LICENSE=21  README.md=55  package.json=60
node_modules/pkce-challenge/dist/  index.browser.d.ts=19  index.browser.js=75  index.node.cjs=83  index.node.d.cts=19  index.node.d.ts=19  index.node.js=78
node_modules/prettier/  LICENSE=7  README.md=104  THIRD-PARTY-NOTICES.md=7941  doc.d.ts=254  doc.js=1573  doc.mjs=1542  index.cjs=789  index.d.ts=959  index.mjs=20382  package.json=207  standalone.d.ts=33  standalone.js=29  standalone.mjs=29
node_modules/prettier/bin/  prettier.cjs=49
node_modules/prettier/internal/  experimental-cli-worker.mjs=2757  experimental-cli.mjs=12799  legacy-cli.mjs=7026
node_modules/prettier/plugins/  acorn.d.ts=6  acorn.js=17  acorn.mjs=17  angular.d.ts=8  angular.js=7  angular.mjs=7  babel.d.ts=18  babel.js=16  babel.mjs=16  estree.d.ts=6  estree.js=44  estree.mjs=44  flow.d.ts=5  flow.js=7  flow.mjs=7  glimmer.d.ts=9  glimmer.js=37  glimmer.mjs=37  graphql.d.ts=9  graphql.js=17  graphql.mjs=17  html.d.ts=13  html.js=25  html.mjs=25  markdown.d.ts=11  markdown.js=70  markdown.mjs=70  meriyah.d.ts=5  meriyah.js=9  meriyah.mjs=9  postcss.d.ts=11  postcss.js=62  postcss.mjs=62  typescript.d.ts=5  typescript.js=22  typescript.mjs=22  yaml.d.ts=9  yaml.js=137  yaml.mjs=150
node_modules/proxy-addr/  HISTORY.md=167  LICENSE=22  README.md=139  index.js=359  package.json=51
node_modules/qs/.github/  FUNDING.yml=12  SECURITY.md=11  THREAT_MODEL.md=80
node_modules/qs/  .nycrc=13  CHANGELOG.md=1014  LICENSE.md=29  README.md=868  package.json=97
node_modules/qs/dist/  qs.js=147
node_modules/qs/lib/  formats.js=28  index.js=11  parse.js=601  stringify.js=417  utils.js=706
node_modules/qs/test/  empty-keys-cases.js=267  parse.js=3722  stringify.js=2573  utils.js=1146
node_modules/range-parser/  HISTORY.md=56  LICENSE=23  README.md=85  index.js=181  package.json=48
node_modules/raw-body/  LICENSE=22  README.md=223  index.d.ts=85  index.js=336  package.json=46
node_modules/require-from-string/  index.js=34  license=21  package.json=28  readme.md=56
node_modules/router/  HISTORY.md=243  LICENSE=23  README.md=636  index.d.ts=188  index.js=784  package.json=59
node_modules/router/lib/  layer.js=354  param.js=47  route.d.ts=118  route.js=248  symbols.js=4  tracing.js=173
node_modules/safer-buffer/  LICENSE=21  Porting-Buffer.md=268  Readme.md=156  dangerous.js=58  package.json=34  safer.js=77  tests.js=406
node_modules/send/  LICENSE=23  README.md=317  index.js=997  package.json=63
node_modules/serve-static/  LICENSE=25  README.md=253  index.js=208  package.json=44
node_modules/setprototypeof/  LICENSE=13  README.md=31  index.d.ts=2  index.js=17  package.json=38
node_modules/setprototypeof/test/  index.js=24
node_modules/shebang-command/  index.js=19  license=9  package.json=34  readme.md=34
node_modules/shebang-regex/  index.d.ts=22  index.js=2  license=9  package.json=35  readme.md=33
node_modules/side-channel/  .editorconfig=9  .eslintrc=12  .nycrc=13  CHANGELOG.md=120  LICENSE=21  README.md=61  index.d.ts=14  index.js=46  package.json=85  tsconfig.json=9
node_modules/side-channel/.github/  FUNDING.yml=12
node_modules/side-channel/test/  index.js=120
node_modules/side-channel-list/  .editorconfig=9  .eslintrc=11  .nycrc=13  CHANGELOG.md=36  LICENSE=21  README.md=62  index.d.ts=13  index.js=111  list.d.ts=14  package.json=77  tsconfig.json=9
node_modules/side-channel-list/.github/  FUNDING.yml=12
node_modules/side-channel-list/test/  index.js=154
node_modules/side-channel-map/  .editorconfig=9  .eslintrc=11  .nycrc=13  CHANGELOG.md=22  LICENSE=21  README.md=62  index.d.ts=15  index.js=68  package.json=80  tsconfig.json=9
node_modules/side-channel-map/.github/  FUNDING.yml=12
node_modules/side-channel-map/test/  index.js=114
node_modules/side-channel-weakmap/  .editorconfig=9  .eslintrc=12  .nycrc=13  CHANGELOG.md=28  LICENSE=21  README.md=62  index.d.ts=15  index.js=84  package.json=87  tsconfig.json=9
node_modules/side-channel-weakmap/.github/  FUNDING.yml=12
node_modules/side-channel-weakmap/test/  index.js=114
node_modules/statuses/  HISTORY.md=87  LICENSE=23  README.md=139  codes.json=65  index.js=146  package.json=49
node_modules/toidentifier/  HISTORY.md=9  LICENSE=21  README.md=61  index.js=32  package.json=38
node_modules/tsx/  LICENSE=21  README.md=32  package.json=70
node_modules/tsx/dist/cjs/api/  index.cjs=2  index.d.cts=35  index.d.mts=35  index.mjs=2
node_modules/tsx/dist/cjs/  index.cjs=1
node_modules/tsx/dist/  cli.mjs=55  client-BtIoWN1-.cjs=1  index-BNfGITxV.mjs=14  index-C8d25ZZY.mjs=1  lexer-CGfpMDSb.cjs=3  lexer-CanA6ArK.mjs=3  loader.mjs=2  package-3-6LCVPB.mjs=1  patch-repl.cjs=1  preflight.cjs=1  register-BhlKhLvV.mjs=2  register-DMa41sX9.cjs=23  repl.mjs=4  require-CACbzWYE.cjs=1  require-Ca4CyT5U.mjs=10  suppress-warnings.cjs=1  temporary-directory-DwK53sq8.mjs=1
node_modules/tsx/dist/esm/api/  index.cjs=2  index.d.cts=37  index.d.mts=37  index.mjs=2
node_modules/tsx/dist/esm/  index.mjs=2
node_modules/type-is/  HISTORY.md=292  LICENSE=23  README.md=198  index.js=240  package.json=51
node_modules/type-is/node_modules/content-type/  LICENSE=22  README.md=71  package.json=52
node_modules/type-is/node_modules/content-type/dist/  index.d.ts=46  index.js=176  index.js.map=1
node_modules/unpipe/  HISTORY.md=4  LICENSE=22  README.md=43  index.js=69  package.json=27
node_modules/vary/  HISTORY.md=39  LICENSE=22  README.md=101  index.js=149  package.json=43
node_modules/which/  CHANGELOG.md=166  LICENSE=15  README.md=54  package.json=43  which.js=125
node_modules/which/bin/  node-which=52
node_modules/wrappy/  LICENSE=15  README.md=36  package.json=29  wrappy.js=33
node_modules/zod/  LICENSE=21  README.md=218  compile.cjs=96  compile.d.cts=1  compile.d.ts=1  compile.js=52  index.cjs=52  index.d.cts=3  index.d.ts=3  index.js=7  package.json=147
node_modules/zod/locales/  index.cjs=36  index.d.cts=1  index.d.ts=1  index.js=1  package.json=7
node_modules/zod/mini/  index.cjs=51  index.d.cts=3  index.d.ts=3  index.js=3  package.json=7
node_modules/zod/src/  compile.ts=56  index.ts=7
node_modules/zod/src/locales/  index.ts=1
node_modules/zod/src/mini/  index.ts=3
node_modules/zod/src/v3/  ZodError.ts=340  errors.ts=13  external.ts=6  index.ts=4  standard-schema.ts=113  types.ts=5138
node_modules/zod/src/v3/benchmarks/  datetime.ts=58  discriminatedUnion.ts=80  index.ts=59  ipv4.ts=57  object.ts=69  primitives.ts=162  realworld.ts=63  string.ts=55  union.ts=80
node_modules/zod/src/v3/helpers/  enumUtil.ts=17  errorUtil.ts=8  parseUtil.ts=176  partialUtil.ts=34  typeAliases.ts=2  util.ts=224
node_modules/zod/src/v3/locales/  en.ts=124
node_modules/zod/src/v3/tests/  Mocker.ts=54  all-errors.test.ts=157  anyunknown.test.ts=28  array.test.ts=71  async-parsing.test.ts=388  async-refinements.test.ts=46  base.test.ts=29  bigint.test.ts=55  branded.test.ts=53  catch.test.ts=220  coerce.test.ts=133  complex.test.ts=70  custom.test.ts=31  date.test.ts=32  deepmasking.test.ts=186  default.test.ts=112  description.test.ts=33  discriminated-unions.test.ts=315  enum.test.ts=80  error.test.ts=586  firstparty.test.ts=87  firstpartyschematypes.test.ts=21  function.test.ts=261  generics.test.ts=48  instanceof.test.ts=37  intersection.test.ts=128  language-server.source.ts=76  language-server.test.ts=206  literal.test.ts=36  map.test.ts=110  masking.test.ts=4  mocker.test.ts=19  nan.test.ts=24  nativeEnum.test.ts=87  nullable.test.ts=42  number.test.ts=176  object-augmentation.test.ts=29  object-in-es5-env.test.ts=29  object.test.ts=431  optional.test.ts=42  parseUtil.test.ts=23  parser.test.ts=41  partials.test.ts=243  pickomit.test.ts=111  pipeline.test.ts=29  preprocess.test.ts=186  primitive.test.ts=440  promise.test.ts=90  readonly.test.ts=114  record.test.ts=171  recursive.test.ts=197  refine.test.ts=313  safeparse.test.ts=27  set.test.ts=142  standard-schema.test.ts=83  string.test.ts=922  transformer.test.ts=233  tuple.test.ts=90  unions.test.ts=57  validations.test.ts=133  void.test.ts=15
node_modules/zod/src/v4/classic/  checks.ts=33  coerce.ts=27  compat.ts=78  deep-partial.ts=76  errors.ts=97  external.ts=57  from-json-schema.ts=944  in-out.ts=45  index.ts=5  iso.ts=20  parse.ts=88  schemas.ts=2937
node_modules/zod/src/v4/classic/tests/  anyunknown.test.ts=26  apply.test.ts=86  array.test.ts=291  assignability.test.ts=402  async-parsing.test.ts=381  async-refinements.test.ts=68  base.test.ts=7  bigint.test.ts=89  brand.test.ts=106  catch.test.ts=604  coalesce.test.ts=20  codec-examples.test.ts=572  codec.test.ts=704  coerce.test.ts=160  continuability.test.ts=374  credit-card.test.ts=76  custom.test.ts=40  cyclic-data.test.ts=985  date.test.ts=92  datetime.test.ts=316  deep-partial.test.ts=380  default-locale.test.ts=32  default.test.ts=455  describe-meta-checks.test.ts=27  description.test.ts=32  detached-methods.test.ts=221  discriminated-unions.test.ts=942  enum.test.ts=305  error-utils.test.ts=917  error.test.ts=1108  file.test.ts=96  firstparty.test.ts=179  fix-json-issue.test.ts=26  from-json-schema.test.ts=1467  function.test.ts=391  generics.test.ts=72  global-config.test.ts=32  hash.test.ts=67  iban.test.ts=81  in-out.test.ts=159  index.test.ts=958  instance-footprint.test.ts=319  instanceof.test.ts=127  intersection.test.ts=334  issue-schema.test.ts=215  jitless-allows-eval.test.ts=39  json.test.ts=109  lazy.test.ts=262  literal.test.ts=128  locales_ka.test.ts=29  locales_ro.test.ts=24  map.test.ts=349  nan.test.ts=21  nested-refine.test.ts=168  nonoptional.test.ts=101  nullable.test.ts=22  number.test.ts=401  object.test.ts=1006  optin-ladder.test.ts=235  optional.test.ts=366  partial.test.ts=497  pickomit.test.ts=211  pipe.test.ts=101  prefault.test.ts=144  preprocess-types.test.ts=44  preprocess.test.ts=351  primitive.test.ts=175  promise.test.ts=81  properties.test.ts=141  prototypes.test.ts=23  readonly.test.ts=184  record.test.ts=885  recursive-types.test.ts=707  redos.test.ts=68  refine.test.ts=693  registries.test.ts=243  set.test.ts=196  standard-schema.test.ts=153  string-formats.test.ts=125  string.test.ts=1440  stringbool.test.ts=124  template-literal.test.ts=812  to-json-schema-methods.test.ts=438  to-json-schema.test.ts=4733  transform.test.ts=378  tuple.test.ts=511  union.test.ts=310  url.test.ts=13  validate.test.ts=645  validations.test.ts=283  void.test.ts=12
node_modules/zod/src/v4/core/  api.ts=1875  checks.ts=1266  compile.ts=2322  core.ts=230  doc.ts=52  errors.ts=543  index.ts=19  json-schema-generator.ts=131  json-schema-processors.ts=934  json-schema.ts=148  memoizer.ts=331  parse.ts=309  regexes.ts=217  registries.ts=105  schemas.ts=5226  standard-schema.ts=159  to-json-schema.ts=857  util.ts=1293  versions.ts=5  visit.ts=193  zsf.ts=323
node_modules/zod/src/v4/core/tests/  cached.test.ts=54  compile-differential.test.ts=1004  compile-generative.test.ts=445  compile-global.test.ts=89  compile-off-by-default.test.ts=26  compile-stats.test.ts=34  compile.test.ts=2036  email-regex.test.ts=140  extend.test.ts=59  index.test.ts=46  polyfill-collision.test.ts=46  record-constructor.test.ts=125  recursive-tuples.test.ts=45  treeshake.test.ts=51  url-no-canparse.test.ts=133
node_modules/zod/src/v4/core/tests/locales/  be.test.ts=124  el.test.ts=214  en.test.ts=22  es.test.ts=180  fr.test.ts=72  he.test.ts=379  hr.test.ts=163  nl.test.ts=46  parity.test.ts=42  ru.test.ts=128  tg.test.ts=85  tk.test.ts=69  tr.test.ts=69  uz.test.ts=105
node_modules/zod/src/v4/  index.ts=4
node_modules/zod/src/v4/locales/  ar.ts=120  az.ts=116  be.ts=188  bg.ts=133  bn.ts=123  ca.ts=121  ckb.ts=140  cs.ts=123  da.ts=128  de.ts=121  el.ts=124  en.ts=136  eo.ts=123  es.ts=145  fa.ts=131  fi.ts=126  fr-CA.ts=121  fr.ts=139  gu.ts=123  he.ts=253  hi.ts=126  hr.ts=135  hu.ts=122  hy.ts=175  id.ts=120  index.ts=63  is.ts=124  it.ts=121  ja.ts=119  ka.ts=128  kh.ts=7  km.ts=124  kn.ts=126  ko.ts=126  lt.ts=243  mk.ts=123  ms.ts=120  ne.ts=128  nl.ts=126  nn.ts=121  no.ts=121  ota.ts=122  pl.ts=123  ps.ts=131  pt-BR.ts=161  pt.ts=159  ro.ts=132  ru.ts=188  sk.ts=123  sl.ts=123  sv.ts=124  ta.ts=123  tg.ts=135  th.ts=124  tk.ts=113  tr.ts=116  ua.ts=7  uk.ts=122  ur.ts=124  uz.ts=120  vi.ts=122  yo.ts=129  zh-CN.ts=121  zh-TW.ts=120
node_modules/zod/src/v4/mini/  checks.ts=33  coerce.ts=27  deep-partial.ts=73  external.ts=52  in-out.ts=45  index.ts=3  iso.ts=66  parse.ts=16  schemas.ts=2051
node_modules/zod/src/v4/mini/tests/  apply.test.ts=57  assignability.test.ts=190  brand.test.ts=94  checks.test.ts=158  codec.test.ts=582  computed.test.ts=30  cyclic-data.test.ts=84  deep-partial.test.ts=54  error.test.ts=41  functions.test.ts=14  index.test.ts=1146  number.test.ts=109  object.test.ts=292  prototypes.test.ts=43  recursive-types.test.ts=341  standard-schema.test.ts=50  string.test.ts=396
node_modules/zod/src/v4-mini/  index.ts=3
node_modules/zod/v3/  ZodError.cjs=167  ZodError.d.cts=164  ZodError.d.ts=164  ZodError.js=143  errors.cjs=36  errors.d.cts=5  errors.d.ts=5  errors.js=9  external.cjs=41  external.d.cts=6  external.d.ts=6  external.js=6  index.cjs=52  index.d.cts=4  index.d.ts=4  index.js=4  package.json=7  standard-schema.cjs=21  standard-schema.d.cts=102  standard-schema.d.ts=102  standard-schema.js=1  types.cjs=3798  types.d.cts=1034  types.d.ts=1034  types.js=3697
node_modules/zod/v3/helpers/  enumUtil.cjs=21  enumUtil.d.cts=8  enumUtil.d.ts=8  enumUtil.js=1  errorUtil.cjs=28  errorUtil.d.cts=9  errorUtil.d.ts=9  errorUtil.js=6  parseUtil.cjs=143  parseUtil.d.cts=78  parseUtil.d.ts=78  parseUtil.js=109  partialUtil.cjs=21  partialUtil.d.cts=8  partialUtil.d.ts=8  partialUtil.js=1  typeAliases.cjs=21  typeAliases.d.cts=2  typeAliases.d.ts=2  typeAliases.js=1  util.cjs=156  util.d.cts=85  util.d.ts=85  util.js=133
node_modules/zod/v3/locales/  en.cjs=112  en.d.cts=3  en.d.ts=3  en.js=109
node_modules/zod/v4/classic/  checks.cjs=53  checks.d.cts=1  checks.d.ts=1  checks.js=1  coerce.cjs=66  coerce.d.cts=17  coerce.d.ts=17  coerce.js=17  compat.cjs=80  compat.d.cts=48  compat.d.ts=48  compat.js=31  deep-partial.cjs=58  deep-partial.d.cts=14  deep-partial.d.ts=14  deep-partial.js=13  errors.cjs=102  errors.d.cts=29  errors.d.ts=29  errors.js=57  external.cjs=97  external.d.cts=19  external.d.ts=19  external.js=17  from-json-schema.cjs=926  from-json-schema.d.cts=12  from-json-schema.d.ts=12  from-json-schema.js=881  in-out.cjs=82  in-out.d.cts=8  in-out.d.ts=8  in-out.js=36  index.cjs=52  index.d.cts=3  index.d.ts=3  index.js=4  iso.cjs=68  iso.d.cts=7  iso.d.ts=7  iso.js=15  package.json=7  parse.cjs=63  parse.d.cts=44  parse.d.ts=44  parse.js=16  schemas.cjs=1676  schemas.d.cts=816  schemas.d.ts=816  schemas.js=1535
node_modules/zod/v4/core/  api.cjs=1269  api.d.cts=335  api.d.ts=335  api.js=1107  checks.cjs=561  checks.d.cts=294  checks.d.ts=294  checks.js=516  compile.cjs=1916  compile.d.cts=65  compile.d.ts=65  compile.js=1866  core.cjs=167  core.d.cts=82  core.d.ts=82  core.js=141  doc.cjs=61  doc.d.cts=16  doc.d.ts=16  doc.js=38  errors.cjs=317  errors.d.cts=225  errors.d.ts=225  errors.js=267  index.cjs=70  index.d.cts=19  index.d.ts=19  index.js=19  json-schema-generator.cjs=122  json-schema-generator.d.cts=65  json-schema-generator.d.ts=65  json-schema-generator.js=99  json-schema-processors.cjs=929  json-schema-processors.d.cts=65  json-schema-processors.d.ts=65  json-schema-processors.js=843  json-schema.cjs=21  json-schema.d.cts=89  json-schema.d.ts=89  json-schema.js=1  memoizer.cjs=360  memoizer.d.cts=15  memoizer.d.ts=15  memoizer.js=311  package.json=7  parse.cjs=233  parse.d.cts=52  parse.d.ts=52  parse.js=175  regexes.cjs=209  regexes.d.cts=90  regexes.d.ts=90  regexes.js=156  registries.cjs=75  registries.d.cts=35  registries.d.ts=35  registries.js=51  schemas.cjs=2699  schemas.d.cts=1275  schemas.d.ts=1275  schemas.js=2636  standard-schema.cjs=21  standard-schema.d.cts=126  standard-schema.d.ts=126  standard-schema.js=1  to-json-schema.cjs=681  to-json-schema.d.cts=154  to-json-schema.d.ts=154  to-json-schema.js=651  util.cjs=964  util.d.cts=280  util.d.ts=280  util.js=873  versions.cjs=27  versions.d.cts=5  versions.d.ts=5  versions.js=5  visit.cjs=214  visit.d.cts=30  visit.d.ts=30  visit.js=169
node_modules/zod/v4/  index.cjs=51  index.d.cts=3  index.d.ts=3  index.js=4  package.json=7
node_modules/zod/v4/locales/  ar.cjs=138  ar.d.cts=5  ar.d.ts=4  ar.js=111  az.cjs=137  az.d.cts=5  az.d.ts=4  az.js=110  be.cjs=195  be.d.cts=5  be.d.ts=4  be.js=168  bg.cjs=152  bg.d.cts=5  bg.d.ts=4  bg.js=125  bn.cjs=140  bn.d.cts=5  bn.d.ts=4  bn.js=113  ca.cjs=139  ca.d.cts=5  ca.d.ts=4  ca.js=112  ckb.cjs=160  ckb.d.cts=5  ckb.d.ts=4  ckb.js=133  cs.cjs=143  cs.d.cts=5  cs.d.ts=4  cs.js=116  da.cjs=147  da.d.cts=5  da.d.ts=4  da.js=120  de.cjs=140  de.d.cts=5  de.d.ts=4  de.js=113  el.cjs=139  el.d.cts=5  el.d.ts=4  el.js=112  en.cjs=152  en.d.cts=5  en.d.ts=4  en.js=125  eo.cjs=141  eo.d.cts=5  eo.d.ts=4  eo.js=114  es.cjs=163  es.d.cts=5  es.d.ts=4  es.js=136  fa.cjs=146  fa.d.cts=5  fa.d.ts=4  fa.js=119  fi.cjs=144  fi.d.cts=5  fi.d.ts=4  fi.js=117  fr-CA.cjs=139  fr-CA.d.cts=5  fr-CA.d.ts=4  fr-CA.js=112  fr.cjs=156  fr.d.cts=5  fr.d.ts=4  fr.js=129  gu.cjs=140  gu.d.cts=5  gu.d.ts=4  gu.js=113  he.cjs=248  he.d.cts=5  he.d.ts=4  he.js=221  hi.cjs=138  hi.d.cts=5  hi.d.ts=4  hi.js=111  hr.cjs=153  hr.d.cts=5  hr.d.ts=4  hr.js=126  hu.cjs=140  hu.d.cts=5  hu.d.ts=4  hu.js=113  hy.cjs=185  hy.d.cts=5  hy.d.ts=4  hy.js=158  id.cjs=138  id.d.cts=5  id.d.ts=4  id.js=111  index.cjs=152  index.d.cts=63  index.d.ts=63  index.js=63  is.cjs=141  is.d.cts=5  is.d.ts=4  is.js=114  it.cjs=140  it.d.cts=5  it.d.ts=4  it.js=113  ja.cjs=139  ja.d.cts=5  ja.d.ts=4  ja.js=112  ka.cjs=144  ka.d.cts=5  ka.d.ts=4  ka.js=117  kh.cjs=12  kh.d.cts=5  kh.d.ts=5  kh.js=5  km.cjs=142  km.d.cts=5  km.d.ts=4  km.js=115  kn.cjs=143  kn.d.cts=5  kn.d.ts=4  kn.js=116  ko.cjs=143  ko.d.cts=5  ko.d.ts=4  ko.js=116  lt.cjs=234  lt.d.cts=5  lt.d.ts=4  lt.js=207  mk.cjs=141  mk.d.cts=5  mk.d.ts=4  mk.js=114  ms.cjs=139  ms.d.cts=5  ms.d.ts=4  ms.js=112  ne.cjs=138  ne.d.cts=5  ne.d.ts=4  ne.js=111  nl.cjs=142  nl.d.cts=5  nl.d.ts=4  nl.js=115  nn.cjs=140  nn.d.cts=5  nn.d.ts=4  nn.js=113  no.cjs=140  no.d.cts=5  no.d.ts=4  no.js=113  ota.cjs=141  ota.d.cts=5  ota.d.ts=4  ota.js=114  package.json=7  pl.cjs=141  pl.d.cts=5  pl.d.ts=4  pl.js=114  ps.cjs=146  ps.d.cts=5  ps.d.ts=4  ps.js=119  pt-BR.cjs=170  pt-BR.d.cts=5  pt-BR.d.ts=4  pt-BR.js=143  pt.cjs=169  pt.d.cts=5  pt.d.ts=4  pt.js=142  ro.cjs=149  ro.d.cts=5  ro.d.ts=4  ro.js=122  ru.cjs=195  ru.d.cts=5  ru.d.ts=4  ru.js=168  sk.cjs=143  sk.d.cts=5  sk.d.ts=4  sk.js=116  sl.cjs=141  sl.d.cts=5  sl.d.ts=4  sl.js=114  sv.cjs=142  sv.d.cts=5  sv.d.ts=4  sv.js=115  ta.cjs=142  ta.d.cts=5  ta.d.ts=4  ta.js=115  tg.cjs=144  tg.d.cts=5  tg.d.ts=4  tg.js=117  th.cjs=142  th.d.cts=5  th.d.ts=4  th.js=115  tk.cjs=134  tk.d.cts=5  tk.d.ts=4  tk.js=107  tr.cjs=137  tr.d.cts=5  tr.d.ts=4  tr.js=110  ua.cjs=12  ua.d.cts=5  ua.d.ts=5  ua.js=5  uk.cjs=140  uk.d.cts=5  uk.d.ts=4  uk.js=113  ur.cjs=142  ur.d.cts=5  ur.d.ts=4  ur.js=115  uz.cjs=140  uz.d.cts=5  uz.d.ts=4  uz.js=113  vi.cjs=140  vi.d.cts=5  vi.d.ts=4  vi.js=113  yo.cjs=139  yo.d.cts=5  yo.d.ts=4  yo.js=112  zh-CN.cjs=141  zh-CN.d.cts=5  zh-CN.d.ts=4  zh-CN.js=114  zh-TW.cjs=139  zh-TW.d.cts=5  zh-TW.d.ts=4  zh-TW.js=112
node_modules/zod/v4/mini/  checks.cjs=54  checks.d.cts=1  checks.d.ts=1  checks.js=1  coerce.cjs=71  coerce.d.cts=7  coerce.d.ts=7  coerce.js=22  deep-partial.cjs=58  deep-partial.d.cts=14  deep-partial.d.ts=14  deep-partial.js=13  external.cjs=95  external.d.cts=16  external.d.ts=16  external.js=16  in-out.cjs=82  in-out.d.cts=8  in-out.d.ts=8  in-out.js=36  index.cjs=51  index.d.cts=3  index.d.ts=3  index.js=3  iso.cjs=83  iso.d.cts=22  iso.d.ts=22  iso.js=34  package.json=7  parse.cjs=37  parse.d.cts=1  parse.d.ts=1  parse.js=1  schemas.cjs=1147  schemas.d.cts=480  schemas.d.ts=480  schemas.js=1002
node_modules/zod/v4-mini/  index.cjs=51  index.d.cts=3  index.d.ts=3  index.js=3  package.json=7
node_modules/zod-to-json-schema/.github/  CR_logotype-full-color.png=11047B  FUNDING.yml=1
node_modules/zod-to-json-schema/  .prettierrc.json=1  LICENSE=15  README.md=390  changelog.md=83  contributing.md=9  createIndex.ts=32  package.json=85  postcjs.ts=3  postesm.ts=3
node_modules/zod-to-json-schema/dist/cjs/  Options.js=51  Refs.js=26  errorMessages.js=19  getRelativePath.js=12  index.js=56  package.json=1  parseDef.js=66  parseTypes.js=2  selectParser.js=109  zodToJsonSchema.js=90
node_modules/zod-to-json-schema/dist/cjs/parsers/  any.js=21  array.js=30  bigint.js=53  boolean.js=9  branded.js=8  catch.js=8  date.js=50  default.js=11  effects.js=11  enum.js=10  intersection.js=56  literal.js=25  map.js=30  nativeEnum.js=20  never.js=15  null.js=14  nullable.js=37  number.js=56  object.js=76  optional.js=25  pipeline.js=24  promise.js=8  readonly.js=8  record.js=65  set.js=24  string.js=356  tuple.js=36  undefined.js=10  union.js=84  unknown.js=8
node_modules/zod-to-json-schema/dist/esm/  Options.js=46  Refs.js=22  errorMessages.js=14  getRelativePath.js=8  index.js=40  package.json=1  parseDef.js=62  parseTypes.js=1  selectParser.js=105  zodToJsonSchema.js=87
node_modules/zod-to-json-schema/dist/esm/parsers/  any.js=17  array.js=26  bigint.js=49  boolean.js=5  branded.js=4  catch.js=4  date.js=46  default.js=7  effects.js=7  enum.js=6  intersection.js=52  literal.js=21  map.js=26  nativeEnum.js=16  never.js=11  null.js=10  nullable.js=33  number.js=52  object.js=72  optional.js=21  pipeline.js=20  promise.js=4  readonly.js=4  record.js=61  set.js=20  string.js=352  tuple.js=32  undefined.js=6  union.js=80  unknown.js=4
node_modules/zod-to-json-schema/dist/types/  Options.d.ts=37  Refs.d.ts=17  errorMessages.d.ts=15  getRelativePath.d.ts=1  index.d.ts=40  parseDef.d.ts=4  parseTypes.d.ts=34  selectParser.d.ts=5  zodToJsonSchema.d.ts=10
node_modules/zod-to-json-schema/dist/types/parsers/  any.d.ts=5  array.d.ts=12  bigint.d.ts=14  boolean.d.ts=4  branded.d.ts=3  catch.d.ts=3  date.d.ts=15  default.d.ts=6  effects.d.ts=4  enum.d.ts=6  intersection.d.ts=8  literal.d.ts=9  map.d.ts=15  nativeEnum.d.ts=6  never.d.ts=6  null.d.ts=5  nullable.d.ts=10  number.d.ts=13  object.d.ts=10  optional.d.ts=4  pipeline.d.ts=5  promise.d.ts=4  readonly.d.ts=3  record.d.ts=13  set.d.ts=13  string.d.ts=73  tuple.d.ts=13  undefined.d.ts=6  union.d.ts=23  unknown.d.ts=4
```
</details>


<a id="phase-two"></a>

## 阶段二实施与复测 · 2026-12-17

Gemini 指定常驻编码、增量缓存、三项分数条件、真实流式反馈、六幅程序化海报及 Apple 风格双态浮层。Codex 在独立画廊执行。该轮 43 项文件摘要保存在 7e100955。正式入口、scripts、src、连接与正式库未改动，未下载模型。两处文件名要求冲突，按保留业务字段执行，图面 SOLEIL / LUNE 对应 sun.png / moon.png。

- gemma-session.ts 沿用 #37 runner 的 JSON Lines，校验和设备准入按会话获取，关闭等待退出。Host 传入当前素材。每库按 ID、版本、SHA、f9972ac 完整修订与 jpeg-640 区分缓存。窗口可操作后异步预热。新收录和换版按缺失项补算。
- ranking.ts 依交接规则保留文字、RRF 与 0.20 边界。样本数至少 4、中位数至少 0.45 时，峰值至少 0.64、抬升至少 0.055，候选不低于中位数加 0.055 及峰值减 0.035。新像素的 [84 个分数及六图 SHA](results/quality.json) 已重测。冷预热 26.48 s，14 次热查中位数 51.83 ms，重开 12.03 s、零图重算。原 8 题与留出 6 题 guided 分别 9/9、4/4，空题各 0/2，RRF 各 2/2。留出仅按查询划分。
- 双套颜色与材质、圆形勾选、清单行号、浮动搜索和附件、审阅与独立预览保留原 DOM 契约。深色窄屏及 125% CSS 放大已复查。最终 npm run check 通过，npm test 64/64。新增 6 项，原有边界未放松。

双端启动至桌面首图可操作 1.52 s。预热中立即提交绿瓶查询，回车至可点击 25.45 s。预热后两条空题分别 98、91 ms 至无匹配，重复绿瓶查询 279 ms 至可点击，再勾选两图 58 ms。总共启动 1 次、编码 6 图和 4 条文本。7d768eff 的旧图首次可点为 36.17 s，旧实现逐问重算。本轮每种界面输入仅计一次，不能把不同冷暖状态当成同条件加速比。

Qwen4-35B-A3B + Splash 真实准入、加载、生成三个阶段均可见。界面轮询间隔 250 ms，16.88 s 看到首个正文片段，43.56 s 完成并送至检查器。模型按顺序识别 DEW、MIST，仍额外附带两段描述，未严格遵守仅返回一句提示词。片段不允许写入，完成后经独立审阅与确认才写入第一张图的提示词。网页回读正文、两图版本顺序、模型和人工确认成功，交互期间页面外部请求为零。

[详细报告](REPORT.md)列出所有截图和脚本。万条同库实验查询 12/12 超过 500 ms，仍需分析预览传输和首屏开销。跨图库泛化、第三方隔离与正式接入均未取得资格。阶段二为实现方复测，尚待 Gemini 独立验收。


<a id="phase-three"></a>
## 阶段三收官 · 2026-12-17

从 7e100955 继续。仅动实验目录，正式入口、模型权重、生产资料和连接配置未变。阶段三要求万条同库查询 p50 ≤ 250 ms、12 次均不超 500 ms，插件关闭、启用、崩溃恢复后各 12 次均不超 500 ms。工作台列表去掉内联 PNG，同源按当前会话、库和版本读取，按视区预取，仍保留公开 SDK Base64。缩略图用调色板 PNG，六张原件 SHA 未变。预览失败可重试。卡片取消逐项毛玻璃，按明确视觉指令保留蓝色选中圈。抽屉可用 Esc、外部点击和按钮收起。相同有序快照和文本的并发请求共享运算，异常退出后等待释放再重建。

双端启动至桌面首图可操作 1.58 s。预热中立即提交绿瓶查询，回车至可点击 24.76 s。预热后两条空题分别 93、90 ms 至无匹配，重复绿瓶查询 99 ms 至可点击，再勾选两图 35 ms。总共启动 1 次、编码 6 图和 4 条文本。7d768eff 的旧图首次可点为 36.17 s，旧实现逐问重算。本轮每种界面输入仅计一次，不能把不同冷暖状态当成同条件加速比。

Qwen4-35B-A3B + Splash 实测显示资源核对、模型加载与流式生成三个阶段。界面轮询间隔 250 ms，15.36 s 看到首个正文片段，23.26 s 完成并送至检查器。本轮改用单句指令，模型输出一句含滴管精华瓶和喷雾瓶的提示词，不能把时长变化归因于推理优化。片段不允许写入，完成后经独立审阅与确认才写入第一张图的提示词。网页回读正文、两图版本顺序、模型和人工确认成功，交互期间页面外部请求为零。

每格为 p50 / 最大值 / 超过 500 ms 的次数。每组 12 次，最近秩 p95 等于最大值。

|查询到首图可点|7e100955 实验|当前实验|当前正式|
|---|---:|---:|---:|
|48 条同库|345.44 / 394.16 / 0|129.60 / 149.83 / 0|114.90 / 132.92 / 0|
|万条同库|544.72 / 617.89 / 12|144.53 / 174.09 / 0|190.03 / 215.66 / 0|
|万条插件关闭|220.60 / 548.52 / 2|105.93 / 136.70 / 0|—|
|万条插件启用|252.30 / 544.22 / 1|100.78 / 127.68 / 0|—|
|万条插件崩溃恢复|230.51 / 543.92 / 2|100.37 / 116.51 / 0|—|

阶段二 14×6 余弦复算门控一致。Gemma 热问中位数 51.83 ms，原题 9/9、留出 4/4，空题均 0/2。并行批次插件恢复切换与小库重开各一次超预算，详见 [报告](REPORT.md)。

独立双视角审查及复核见 [REVIEW](REVIEW.md)，包括浮点门槛、启动关闭竞态、失败重试和时间限制。实验包类型检查和 71/71 项通过，44 个源码及配置摘要见 [清单](results/candidate.sha256)。验证范围限隔离原型和本机已有模型，跨图库泛化、实际读屏、Photoshop、正式迁移和第三方运行隔离未验。阶段三停止于本地提交，等待最终验收。

## 阶段四 B · 2026-12-17

从 481bd085 继续，新增本机 MiniCPM-V 4.7 1B Q4_K_M 标签、单素材右栏和单图放大。不更改正式工作台、连接或库，不关闭上一轮演示。阶段四明确允许在 #37 两个已有模型外复用本机 MiniCPM。引擎 b13360 隔离解包，仅首次请求启动。Gemma 常驻只保留内存，加载和编码分别申请执行许可，避免锁死标签任务。完整双端实测已覆盖 Gemma 预热、网页生成与采纳、桌面读 v2、再检索 6/6。搜索不纳入待确认标签。原尺寸路由同时检查 details 和既有 copy 权限。

[固定格式实测](results/minicpm-tags.json)冷启 6.444 s。32 / 48 / 64 上限单图热中位 320.5 / 321 / 323 ms，有效格式 5/6、6/6、6/6。32 截断 PEACH。默认 48。白图原始均有误报，完全恒定像素保护后最终建议均为空。见 [阶段报告](REPORT.md) 与 [审查记录](REVIEW.md)。单击缩略图预留 520 ms 双击时间，放大只读单图。窄窗右栏独立滚动，状态不叠加。保留 63 个原 ID 和全部旧测试，未加入工作集。正式路径 doctor 使用 dam-0b467bcfcda63846，证据在 .scratch/verify-dam/doctor-HyAVcz。

最终 87/87 通过，51 个候选摘要。万条同库 p50 / 最大值 152.38 / 175.52 ms，0/12 超标，较阶段三 p50 增加 7.85 ms。48 条 128.23 / 165.74 ms，插件关闭、启用、崩溃恢复 p50 99.52、100.59、96.40 ms，全部未超标。双视角审查及复核已处理已知阻断。用户原展示进程留用，等待验收后另行决定是否切换。

<a id="phase-five"></a>
## 阶段五 · 2026-12-17

基线 15aa8c5a。独立演示仍用旧进程，验收后再切换。仅改实验。输入框单纯聚焦未能独立复现清空，旧版在值未变的 input 事件和删除已提交词时可稳定复现。换词期间保留图像并禁止误点，清空自动恢复，重复提交保留位置，显式刷新另行处理。空查询有界翻页，迟到标签写回与当前查询隔离。每张合成图从真实像素得到六色和占比，点击色带复制，点击色值筛选，同色或顶部按钮解除。六图原件摘要未变。

MiniCPM Q4_K_M 冷启 4.750 s，64 / 96 / 128 最近秩热 p50 为 399 / 396 / 391 ms。三档均能解析六条 JSON，64 档月相达到上限不采纳。--select 自动选择 128，六图建议数 8、8、6、8、7、8。空白图模型本身均误报，恒定像素检查后无建议。万条同库 173.45 / 185.36 ms，0/12 超标，100 条 18,147 B。[阶段报告](REPORT.md)与[双视角复核](REVIEW.md)记录口径和局限。旧章节按当时提交读取。

最终类型检查和 94/94 项回归通过，含 7 项新增。53 项候选摘要通过。独立复核确认 Standards 与 Spec 均无已知未修复阻断。统计区分可解析 JSON 与引擎截断，迟到标签写回的编辑和翻页时序均有失败再修复证据。复现日志位于 .scratch/gallery/p5-last.log。正式 doctor 证据在 .scratch/verify-dam/doctor-28pOmx。
