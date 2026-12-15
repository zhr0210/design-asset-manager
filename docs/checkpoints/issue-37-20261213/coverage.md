# #37 的 36 项验收对照

截至 2026-12-15。[统一终审](final-review.md)区分本轮安装副本与早期构建。按[总规划](https://github.com/zhr0210/design-asset-manager/issues/37)的直接子项列出入口、能复核的结果和未满足条件。数字是工单编号。未通过的对照不作为替换原入口或默认启用模型的依据。这里不改变 GitHub 状态。

- [工作台的十轮核对](workbench.md)和[独立安装副本](installation.md)分别标明输入、平台和观测方式。两者都包含构建号 `dam-787809ee77f0c26f`，分别使用开发入口和安装入口。
- [分批实现与复验](README.md)保留每次调试、失败和重跑。下表中的“受控”指使用替身、合成输入或模拟设备事件，不能证明模型能力、真实服务质量或用户体验提升。
- 通用缺口包括 Windows 两端、16 GB 参考机、屏幕阅读器真实播报、物理多屏和目标用户独立操作。无模型查找、人工编辑和原件接收有独立证据。

原有设置深链接、快捷键、焦点和错误指引见[入口与返回动作对照](entrypoints.md)。

## 从收录到找回

| 工单 | 操作入口 | 本轮已有证据 | 缺口与保留方式 |
|---|---|---|---|
| [#38](https://github.com/zhr0210/design-asset-manager/issues/38) | [同名海报](workbench.md)，分别从两端起步 | 用人工描述锁定七月版。两轮各 63 对截图和可访问性记录，另列六项结果的可测范围。 | 不从脚本推算真人耗时或选对率。OCR 组须排除其他线索。 |
| [#39](https://github.com/zhr0210/design-asset-manager/issues/39) | [资料库管理和旧库只读找回](installation.md) | 旧 DAM 取回七月原件，缺原件时不以预览替代。完整备份另处重开，核对原件、编辑、引用、派生与[两套向量库](vector-restore.md)。 | 旧版遇到未知库须停写。未覆盖所有旧标签页重连和物理断网。 |
| [#40](https://github.com/zhr0210/design-asset-manager/issues/40) | [搜索、检查器、密度和材质](layout-protocol.md) | 宽窄两档比较。浮出面板各遮一张，密排文字低于预设 12 px。顶部指针行程更短。 | 未证实首次发现更快。保留底部搜索、预留侧栏和手调密度。 |
| [#41](https://github.com/zhr0210/design-asset-manager/issues/41) | 双端笔记、关库和恢复面板 | 正式入口发生并发修改，可拆分保留两页。受控回执丢失、切库、排空另验。[安装版](installation.md#migration-interrupt)验证两种中断。 | [失锁后核对](final-review.md)保住检查器输入，重开确认后仅推进一版。真实断网未验。 |
| [#42](https://github.com/zhr0210/design-asset-manager/issues/42) | 搜索框、标签和属性筛选、Enter 提交 | 未标签、未分类和媒体类型分别只有第 81 项命中。页长与排序回归通过。[输入与 Host 用时](README.md#search-latency)分开计量。 | [回收后计数](final-review.md)分开列当前显示数与上次查询总数。保留 180 ms 自动派发与显式回车。 |
| [#43](https://github.com/zhr0210/design-asset-manager/issues/43) | 工作集定位素材，后退 | [安装版两端分别静置 20 分钟](final-review.md#同名海报返回和接收)，一次后退找回七月版、三张勾选和两张隐藏提示。跨页与焦点图移除另有路由回归。 | [返回时页面焦点](entrypoints.md)已核对，原生辅助功能焦点未确认。外部例图过期须重选。 |
| [#44](https://github.com/zhr0210/design-asset-manager/issues/44) | [建库、复制收录、工作集、回收站、交付](workbench.md) | 无真实模型，两端交换起点，浏览器取走七月原件，Inkscape 核对原图。恢复后次序为 Proof、Tidal、Blank。 | 文件选择器和工作台路径已核对，系统拖入、拖出与每种中断仍须逐端验收。 |

## 本机处理与检索

| 工单 | 操作入口 | 本轮已有证据 | 缺口与保留方式 |
|---|---|---|---|
| [#45](https://github.com/zhr0210/design-asset-manager/issues/45) | 设置里的模型库、锁定与移除 | 合成安装文件和受控传输验证复用、空间检查、版本锁定、归档和共享依赖保护。 | 真实组合的安装、移除、设备推荐与离线升级仍缺证据。已安装不能当成任务已验证。 |
| [#46](https://github.com/zhr0210/design-asset-manager/issues/46) | [资源设置、排队与释放](README.md#device-wake) | 模拟唤醒、过时采样、取消等待和迟到退出。独立进程计量另验。 | 物理休眠、真实显存和并驻峰值未验。保持单项重型推理。 |
| [#47](https://github.com/zhr0210/design-asset-manager/issues/47) | 非助手视觉任务确认页 | 合成回环中核对 Pi 与兼容服务、取消、重复通知、处理位置、费用提示和未知结果。 | 无外发。未验证实际云计费或同一真实引擎两条适配路径的完全等价性。 |
| [#48](https://github.com/zhr0210/design-asset-manager/issues/48) | 新收录后按项分析、检查器人工核对 | 受控服务仅处理新收录的一份。暂停、重启、人工确认、拒绝与重跑有双端读回。 | 缺 MiniCPM 量化对照和真实去月份文字查找。保留原绑定，不启动未验证队列。 |
| [#49](https://github.com/zhr0210/design-asset-manager/issues/49) | [同一张图的三个分析项](README.md#analysis49) | 11 张开发样图和受控响应，验证合并条件、取消、截断、分字段提交、崩溃后核对和补缺。 | 无真实留出集和模型峰值。联合处理保留在开发对照，不能用替身决定默认方案。 |
| [#50](https://github.com/zhr0210/design-asset-manager/issues/50) | [全文修订、局部补读和定位](README.md#ocr-recheck) | 合成转录双端校改、还原、重开与检索。真实图片预处理核对透明、旋转和裁切。 | 未测真实识别准确率。局部无字保留全文，无可靠坐标时手动遮挡。 |
| [#51](https://github.com/zhr0210/design-asset-manager/issues/51) | [图文查找与回退](README.md#search-delivery) | 受控验证模型失效、取消、连续断线、迟到排序和按住卡片时的目标稳定性。文字先出的试验报告首次与最终两段等待。 | 缺实际 EmbeddingGemma 2 文图编码和独立留出。沿用完整返回和当前融合。 |
| [#52](https://github.com/zhr0210/design-asset-manager/issues/52) | [查找方式里的库内与外部例图](README.md#example-search) | 受控同图与硬条件核对、库内向量复用、外部授权撤销及禁止保存。正式双端无可用运行器时明确暂停。 | 未验真实模型上的双端相似质量。外部文件不得进入搜索历史、备份或草稿。 |
| [#53](https://github.com/zhr0210/design-asset-manager/issues/53) | [图文覆盖与恢复](vector-restore.md) | 受控 A → B → A、试算一张、同总数换图、错误配对和旧游标。安装版恢复双空间并重建两组各 2/2，缺运行器时禁止切换。 | 真实双模型切换和增量生成待验。保留原空间，回切前也要核对有效成员。 |
| [#54](https://github.com/zhr0210/design-asset-manager/issues/54) | [探索相似](README.md#similarity)、[排序对照](README.md#exploration-comparison) | 只对照有向量的首批最多 80 份。合成反例中探索重排使以图目标跌出前十。 | 保留精确命中、原排序、别名和现行规则。真实语种效果及构图多样性待盲评。 |
| [#55](https://github.com/zhr0210/design-asset-manager/issues/55) | [设备恢复和进程对照](README.md#residency-comparison) | 117 次受控启动与退出，含 54 次排队取消。实际 Inkscape 处理有共存观测。 | 没有验证真实双模型同时运行。观察到的改善未超过基线波动，不推荐共驻。 |

## 画布、检查与交付

| 工单 | 操作入口 | 本轮已有证据 | 缺口与保留方式 |
|---|---|---|---|
| [#56](https://github.com/zhr0210/design-asset-manager/issues/56) | 底部搜索、导航、卡片与检查器 | 原比例画面不再被静息角标遮住。双端 Tab、Space、滚动、合成高对比和减少动效有记录。 | [原有视频网址占位文字](workbench.md)约 2.44∶1。[本轮复验](final-review.md)网页最低 4.75∶1，桌面 16.14∶1，活动库浮窗正文最低 4.95∶1。未穷举所有背景。 |
| [#57](https://github.com/zhr0210/design-asset-manager/issues/57) | 文件夹、AI 文件夹、检查器与批量操作 | 筛选后可逐个移除隐藏成员，失败按缺项补做。双端合成建议在重跑与重启后保留人工判断。 | 批量中断与换库主要由合成路由验证。真实模型判断与键盘读屏待验。 |
| [#58](https://github.com/zhr0210/design-asset-manager/issues/58) | 色带右键或 Shift+F10、颜色筛选与色板 | 旋转、透明、ICC 和比例用例，确认后才应用颜色。测量来源随手填颜色清除，双端可读回。 | 保留文字条件。未验证所有系统色彩管理组合或读屏播报。 |
| [#59](https://github.com/zhr0210/design-asset-manager/issues/59) | 智能筛选 → 保存当前搜索 | Tidal 从一份增至三份，工作集不扩张。外部例图拒存、依赖变化暂停。[中断后按请求核对](installation.md#migration-interrupt)。 | [升级预检](final-review.md)已区分空间不足和备份不受支持。不能确认时禁止静默重试。 |
| [#60](https://github.com/zhr0210/design-asset-manager/issues/60) | 勾选后比较、联动缩放、单图或加入工作集 | 并排与单图返回，重排后另一端保留成员和次序。采用工作集新基准时仍核对旧来源版本。 | 保留单图切换。尚无独立用户的版本选对率和时间优势。 |
| [#61](https://github.com/zhr0210/design-asset-manager/issues/61) | Space 专注、笔记、视频参考帧 | 正式入口解码、截取、备注、跨端取回 PNG 与重开。受控复验同帧、异帧、集合变化和捕获结果未知。 | 保留原件。原生编辑、真实输入法和多种长视频待验。推演草稿问题见 #69。 |
| [#62](https://github.com/zhr0210/design-asset-manager/issues/62) | 从卡片或工作窗定位、停靠与找回 | 跨页定位及焦点保留有路由回归。负坐标、相邻屏、拔屏与隐藏条用几何和受控窗口对照。 | 未执行真实异缩放拔屏、设备休眠和 Windows。不可据模拟推断多屏合格。 |
| [#63](https://github.com/zhr0210/design-asset-manager/issues/63) | 设置分类、资料库管理、旧库只读入口 | 路径草稿和连接表单分别保护，诊断错误可重读。窄窗键盘回归和真实旧库读取失败分开核对。 | 双端已实按左侧模式按钮。系统权限、读屏与跨版本切库需另验。 |
| [#64](https://github.com/zhr0210/design-asset-manager/issues/64) | 来源与使用条件、单件副本、工作集批量交付 | [两轮下载及 Inkscape 接收](workbench.md)。重名、来源替换、历史副本、部分失败与断连有独立反例。 | 系统拖出、剪贴板和其他接收软件未全面验证。准备或下载成功不能当作接收。 |
| [#65](https://github.com/zhr0210/design-asset-manager/issues/65) | 处理副本、预览、遮挡与撤销 | 从图片和视频帧核对输出尺寸、遮挡、边界与输入摘要。正式路径与受控原生写入分别记录。 | 无可靠文字框时手动处理。跨格式编辑器、原生冲突与低空间路径不作普遍保证。 |

## 助手、独立图形文件与整体验收

| 工单 | 操作入口 | 本轮已有证据 | 缺口与保留方式 |
|---|---|---|---|
| [#66](https://github.com/zhr0210/design-asset-manager/issues/66) | [本机助手](README.md#local-assistant)、选区附图和快捷键 | 正式两端保留各自问题与图序，桌面移动和置顶。受控响应验证流式、排队、停止与撤权。 | 未验证真实模型归属或真人发现率。没有合格组合时禁止发送。 |
| [#67](https://github.com/zhr0210/design-asset-manager/issues/67) | [macOS Splash 验证](README.md#assistant-platforms) | 核对 Unsloth UD 分片、PLE 和投影。M2 Max 未达到该固定版本要求，离线命令在读图前拒绝。 | 本机未获得资格，不推荐任何档位。没有真实推理、工具、压力或离线重开数据。 |
| [#68](https://github.com/zhr0210/design-asset-manager/issues/68) | [Windows Strata 清单](README.md#assistant-platforms) | 核对固定版标准档与发布摘要，合成设备验证拒绝和选择条件。 | 无 Windows 实机或显卡数据。未安装和执行 Strata，不启用。 |
| [#69](https://github.com/zhr0210/design-asset-manager/issues/69) | 送到检查器核对，分别保存推演提示词和修改建议 | 受控构建验证图序、显式 v21 备份升级、双端冲突和回读。安装版独立恢复已确认内容。 | [专注只读与恢复](final-review.md)通过，旧票据不能用于新建议。真实模型工具待验。 |
| [#70](https://github.com/zhr0210/design-asset-manager/issues/70) | [SVG 描摹与独立导出](vector-results.md) | 比较纯几何、去噪与 Inkvec。正式路径核实孔洞、缩放、同名保护和 Inkscape 修改路径后另存重开。 | 采用核过的内置几何路径。未验证端到端模型，不默认去噪，不对照片或复杂渐变承诺保真。 |
| [#71](https://github.com/zhr0210/design-asset-manager/issues/71) | 另存 SVG 入库、恢复和再次交付 | 双端独立身份、来源及安全预览，恢复后再次外部编辑。安装版旧程序拒绝写 v19 副本。 | 继续拒绝任意外部 SVG 直接入库。保留新版读取程序，不做可写降级。 |
| [#72](https://github.com/zhr0210/design-asset-manager/issues/72) | [早期工作台](workbench.md)、[双端长时返回](final-review.md#安装副本与浏览器)、[性能复测](performance.md) | 前轮 518 对证据，14 幅外部画面吻合。首轮优化后 700 次 Host 检索 p95 为 71.7 毫秒。最新安装件 676 对证据，模式切换最慢 39 毫秒。全命中别名自动查找试点击 p95 为 155 毫秒，回车为 198 毫秒。 | 普通复制后首启 p95 为 2.884 秒，快速克隆后为 3.040 秒。待参考机、真实目标用户、物理多屏与 Windows。 |
| [#73](https://github.com/zhr0210/design-asset-manager/issues/73) | [旧版与回切](installation.md)、[恢复两套向量](vector-restore.md)、[本轮安装件](final-review.md#故障复验) | macOS 卷外启动。复核旧版拒写、独立恢复、低容量、失锁、升级事务早期中断和落盘后重启核对。 | 旧标签页保持中断，新入口读回已确认筛选。未覆盖签名升级、写回页中断、物理断网、合格模型和 Windows。保留备份，不发布。 |
