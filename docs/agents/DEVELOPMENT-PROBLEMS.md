# 本地开发问题

本页是开发问题明细的权威记录，不是产品任务中心或新的长期实施队列。当前获批工作归[TASK](../../TASK.md)，跨系列责任归[主台账](../tasks/TASK-REGISTRY.md)，实际能力归[CURRENT-STATE](../handoff/CURRENT-STATE.md)。

从 `npm run context:route -- --task "具体任务" --json` 的 `feedback.problems` 找到相关条目。开始前核对当前代码、运行身份和最新用户要求；旧报告不证明问题仍存在。未经当前目标纳入的问题仅登记。

## 记录约定

每项有唯一 `DAM-PNNN`、影响与复现线索、当前责任/状态、下一检查和证据。相同问题多来源合并到同一项。`Routes` 使用现有路由 ID，`Group` 为 common/frontend/host/integration；这些是检索元数据，不是执行权限。

`Status`：needs-reproduction（待核实）、open（已复现）、in-progress（当前任务认领）、blocked（有具体依赖）、resolved（复验已成立）、not-planned（有明确决定）。认领时写当前任务与候选；结束时保存实际结果与下一步。只通过静态检查、无法复现或缺适用环境不能改为 resolved。格式与处理规则见[开发指南](../../CONTRIBUTING.md#9-本地开发反馈闭环)。

<a id="dam-p001"></a>

### DAM-P001 — 旧键盘回归缺少当前搜索 Client 接口

- Routes: asset-discovery, asset-workspace
- Group: frontend
- Status: resolved
- Check: 核对当前查询 Client 与旧键盘夹具的完整接口，在隔离运行中确认是否仍因缺 searchAssetsPage 而超时；正确修复夹具后保留键盘行为断言并执行相关检查。

2026-10-14 在 dam-d96e08246b8b97c4 [记录素材按钮检查前超时](../checkpoints/settings-integration-20261014/README.md#内部验证与缺口)。2026-12-13 #37 从 9a25f5d 复现，补齐 Host 查询与选中行读取、正式样式。隔离 Chromium 的键盘、选区、分页与焦点恢复复验退出 0。详见[候选与复验范围](../checkpoints/issue-37-20261213/README.md#失败与复验)。

<a id="dam-p002"></a>

### DAM-P002 — 后台 OCR 与视觉 AI 扩展回归未完整收尾

- Routes: ai-analysis, ai-runtime
- Group: host
- Status: resolved
- Check: 在隔离范围定位旧回归停在哪个阶段，区分断言等待、Worker 退出、Host 收尾与环境问题；保存超时证据并确认自有进程退出，不以最终断言输出替代执行结束。

2026-10-14 [原记录](../checkpoints/settings-integration-20261014/README.md#内部验证与缺口)中 OCR 停在 14 项后，视觉 AI 挂起。2026-12-13 #37 从 9a25f5d 实查，后台 OCR 隔离集成 35 项已正常退出。视觉 AI 合成服务测试在实际空闲内存偏低时等候预算。固定测试采样并补齐收尾后，offline-1 的受控 HTTP 与后台 OCR 均退出 0。详见[复验](../checkpoints/issue-37-20261213/README.md#失败与复验)。此结论限于测试生命周期，真实推理只用现有模型，不下载权重。

2026-12-14 补查后台识别环境切换时，同一合成测试只固定了调度器内存，真实资源账本仍按系统瞬时空闲内存等待，92 秒未结束。改用调度器的受控内存样本后，运行器变更、准入释放和后台集成三组都退出 0。生产预算保持不变。详见[文字复验](../checkpoints/issue-37-20261213/README.md#ocr-recheck)。

2026-12-14 [助手双端测试](../checkpoints/issue-37-20261213/README.md#local-assistant)的空配置构建不采集设备数据，原先用瞬时空闲内存导致文字索引等待。仅在隔离测试明确配置资源样本。另在备份与资源回归中区分实际余量允许与拒绝，用充足样本独立测未确认退出。原 55 秒超时，修复后 `resources66-b` 五项正常退出。正式入口继续按设备采样。

<a id="dam-p003"></a>

### DAM-P003 — 空库提前读取素材和浏览器缺少标签页图标

- Routes: desktop-shell, asset-workspace
- Group: integration
- Status: resolved
- Check: 隔离双端走空库和设置往返，分别检查未就绪时的素材、标签读取和浏览器资源日志。确认打开素材库后仍能加载和重试。

[原始 WARN](../checkpoints/settings-integration-20261014/README.md#实际界面验证)没有记录请求明细。2026-12-14 在 #37 的 doctor-HatzOP 复现两端各一次素材加载错误。Store 模块初始化早于工作区就绪，移除抢先读取后由工作区会话负责首载。doctor-SsqXYV 的 Chromium 资源日志另见一次默认图标 404。启动过渡页声明空图标，正式界面提供本地标签页图标。候选 dam-c863a9119adb4328 的 doctor-EVwjk0 双端复验归零。Electron 开发警告单列。详见[本轮证据](../checkpoints/issue-37-20261213/README.md#empty-start)。

2026-12-14 另在[带助手关库、重开](../checkpoints/issue-37-20261213/README.md#local-assistant)复现加载提示。这次由冻结时旧窗口状态通知、跨库重放定位和未就绪后回退读库触发。覆盖排空、失败和重开，双端定向复验无切库请求错误。没有观察到图标问题复发。

## 已解决项的保留方式

resolved 条目保留原因、修复候选、原失败和复验链接，路由不默认把它列成待处理问题。提炼经验时引用该 id 与证据，不复制一份问题状态；归档/不计划也要保留决定来源。不要用路由输出的建议自动执行历史任务。

<a id="dam-p004"></a>

### DAM-P004 — 经验积累后元数据预算会阻断整个源码路由

- Routes: agent-governance
- Group: common
- Status: resolved
- Check: 在隔离记录中增加足够长的相关问题与经验，确认源码路由仍成立、完整检查未截断、延后数量准确且预算不超限；必需上下文无法容纳时仍明确报错。

类型：开发工具行为。2026-10-15本任务认领并复现：各12条相关问题/经验、每条416字符检查，在原实现上实际返回BUDGET_UNSATISFIABLE，元数据估算8776 tokens超过4000上限。

原因：反馈只按条目数量截取，没有按路由输出字节预算收敛。修复在完整条目边界延后记录，保留各类至少一项，提示回原索引读取余项。证据与最终源码身份见[本轮结果](../checkpoints/development-feedback-20261015/README.md)。聚焦回归包含实际上下文路由及记录更新；这是工具资格，不是应用UI/模型验收。

<a id="dam-p005"></a>

### DAM-P005 — 检索路由仍把已接线的 Host 查询描述为未来实现

- Routes: asset-discovery, agent-governance
- Group: integration
- Status: resolved
- Check: 对照Library调用、useHostAssetSearch、共享Client和模块README核对路由说明；源码接线、模型资格与目标能力分别记录，不用旧导航摘要否定现有实现。

类型：上下文导航事实错误。2026-10-15静态核对发现路由仍描述为加载素材上的内存词法匹配，并把索引/向量/以图全部记为未来。当前源码明确通过searchAssetsPage和retrieval.query调用Host；本任务修正该路由说明，并将实际查询消费者与Host模块README纳入按需读取。

修复与路由检查见[本轮结果](../checkpoints/development-feedback-20261015/README.md)。仅修正导航事实，没有重新宣称真实模型、全规模或平台用户资格；其他路由的历史状态按相关任务继续核对。

2026-12-13 复验同一事故时，路由正文已修正，返回包仍带有一条相反的旧警示。本次删除残留警示并增加[输出回归](../../scripts/agent-context-router.test.mjs)。保留模型文件和探针不能证明检索资格的限制，见[复验记录](../checkpoints/agent-governance-20261213/README.md)。


<a id="dam-p006"></a>

### DAM-P006 — 文档与路由的旧交付摘要指向错误执行链

- Routes: agent-governance, asset-lifecycle, library-creation, capture-intake, ai-runtime, model-library
- Group: integration
- Status: resolved
- Check: 对照Main注册、生产Active Library工厂、managed模型/Runtime与子系统正文，确认普通入口不再指向旧全局删除或禁用Runtime；执行导航、条款保全和相关路由回归，保留产品资格差别。

2026-10-15本轮静态复现：旧路由把Active Library删除描述为全局hard-delete、Copy仅为tracer，模型管理全记未实现，Runtime旧IPC反记现行；ADR索引仍写仅内存词法检索。实际Main组合及Client消费不同。根因是多个手写交付摘要随实现演进失同步。已有DAM-P005是前次检索路由的独立修复，本项覆盖新发现的同类记录，不把重读同一事故当第三次。

本任务已修正相应摘要、建立子系统正文和正式读取/写回入口，并保留旧tracer/禁用通道的限定语义。最终复验与身份见[重建检查点](../checkpoints/documentation-rebuild-20261015/README.md)，源码/路径与完整治理回归均已核对；未重新宣称UI、模型或原生资格。

<a id="dam-p007"></a>

### DAM-P007 — 从符号链接启动上下文命令只返回成功码

- Routes: agent-governance
- Group: common
- Status: resolved
- Check: 分别从脚本和目录别名执行检查、错误参数与普通导入，核对进程状态、有效输出和导入无副作用。

2026-12-13 在 d3090d4 复现。Node 解析入口链接后，两条 CLI 用调用路径与模块物理路径比较，导致跳过执行。现按主模块身份判断，旧 Node 比较真实路径。[治理回归](../../scripts/documentation-governance.test.py)和[证据](../checkpoints/agent-governance-20261213/README.md)保留本次复验范围。

<a id="dam-p008"></a>

### DAM-P008 — 文档同步漏掉显式声明的来源

- Routes: agent-governance, release-packaging
- Group: integration
- Status: resolved
- Check: 用根目录和隐藏目录的已声明来源验证严格检查。缺少拥有者正文或有效理由须失败，同名无关文档不能通过。

2026-12-13 在 d3090d4 复现。同步脚本先过滤代码前缀，导致 package.json 和模块索引组合返回空影响并放行。改为先按映射选择来源，再对剩余代码判断漏映。详见[检查与反例](../checkpoints/agent-governance-20261213/README.md)。

<a id="dam-p009"></a>

### DAM-P009 — 空配置下添加免认证服务时设置等待无响应

- Routes: ai-analysis, ai-runtime, settings-paths
- Group: integration
- Status: resolved
- Check: 用全新隔离配置在收录后进入桌面模型设置，再用网页保存免认证回环服务。核对未绑定且没有旧凭据时不会主动探测系统安全存储，显式操作仍检查。

2026-12-14 macOS 首次两轮卡在打开设置，第三轮网页保存连接时超时。连接状态读取对每条记录都探测系统存储。针对免认证且没有凭据的记录移除这一步，保留未探测语义。隔离服务和正式双端重开复验通过，详见 [#37 的回归记录](../checkpoints/issue-37-20261213/README.md#organization-review)。
