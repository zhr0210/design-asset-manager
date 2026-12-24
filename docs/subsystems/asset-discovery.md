# 文字、颜色、语义与图像检索

本页描述当前源码的跨层职责与运行路径；不是运行验收或目标全量交付声明。返回[子系统目录](README.md)，具体用户契约见[产品/目标规格](../product/README.md)与[交互目录](../design/README.md)。

## 职责与状态权威

Host拥有文字/颜色派生索引、分页快照及持久canonical向量；派生索引可重建，不取代原件、人工内容和证据。Renderer使用searchAssetsPage与retrieval.query，不在已加载几行素材上重建全库权威。

语义/图像的向量生成与模型/资源准入协作见[AI执行](ai-system.md#execution)，索引空间、查询、分页和命中解释仍由本搜索系统拥有；不能因共享模型而合并结果权威。

## 正式入口与运行链

检索结果从查看按钮进入检查器，勾选后可比较。退出比较后沿用查询、顺序和选区。保存检索条件仍使用智能筛选。集合操作已按 [ADR 0495](../adr/0495-retire-focus-and-work-sets.md) 退役。

[画布查询](../../src/renderer/components/library/canvas/useHostAssetSearch.ts)在输入法完成组词后更新查询。普通文字查询比较前后两次输入，扣除相同的前缀和后缀。一次插入或替换两个及以上 Unicode 码点时，下一次定时任务就发出查询。单字输入与退格仍合并 70 毫秒内的变更。空词切换快速筛选不等打字，图文请求保留 180 毫秒的合并窗口。回车只提交尚未发出的当前请求。更改页面位置但没有改变检索条件时，画布不重复同步文件夹和快捷筛选。

Host 在[排序快照](../../src/main/asset-search/README.md)中记录命中顺序和素材版本。简单筛选在 SQLite 内计算成员，复杂条件仍要逐批检查。翻页时从当前库取回可展示的素材，不能直接用索引里的历史内容显示。

首屏查询可能早于素材清单完成。空词文字查询若一页已包含全库，已刷新成员和清单的数量、顺序与版本逐一吻合，保留准确计数。分页、图文、智能筛选、人工文件夹、未分类和颜色筛选不靠这次比对推断总数。成员变化后继续标注上次查询的总数，等用户主动重查。

旧库按名称能找到、按描述找不到时，先辨明库类型和“描述”的含义。[旧 DAM 只读找回](library-lifecycle.md#legacy)的[搜索实现](../../src/main/legacy-readonly-workspace/legacy-readonly-workspace.ts)只匹配标题、文件名和标签。较早的受管库可以按已保存的描述原文查文字，也可以描述画面做语义查询。前者不需要向量。仅凭无结果不能决定升级或重建。

在受管库核对活动库和文件夹、标签、颜色等筛选，再沿 [useHostAssetSearch](../../src/renderer/components/library/canvas/useHostAssetSearch.ts) 核对共享 Client 的调用。

- **找已写入的文字。** “文字与标签”经 `searchAssetsPage` 查询 Host 文字索引。用当前描述的一段原文对照，核对[文字来源和人工编辑优先级](../../src/main/asset-search/README.md)。这条路径无需模型或向量。
- **用一句话描述想找的画面。** 画面含义、图文混合和以图搜索经 `retrieval.query`。再查[模型与索引空间](../../src/main/retrieval-workspace/README.md)和[准备范围](../../src/renderer/components/library/canvas/RetrievalSearchControls.tsx)。准备向量需要明确选择范围，查询本身不授权重建或切换空间。
- **在当前结果里找相似的几张图。** 通过「探索相似」查看首批图片之间的关系。核对范围与门槛见[相似推荐与分组](../../src/main/retrieval-workspace/README.md#相似推荐与分组)。当前保留原排序。

普通文字输入在图文模型缺失或运行中不可用时，会按原条件给出文字结果。续页维持原方式，显式重查可再试模型。纯例图与绑定空间的智能筛选单独处理。工作台等待整页结果。已开始操作时的顺序保护和受控分次显示实验见[结果交互](../../src/renderer/components/library/canvas/README.md#查找结果与操作目标)。命中依据、部分覆盖和中断条件见[图文查询](../../src/main/retrieval-workspace/README.md#图文查找中断与命中依据)。

排查另一端的结果时，已有行刷新保留分页快照，[重新查询](../../src/renderer/routes/Library.tsx)才重新确定成员与排序。区分通知到达、手动刷新后可见和关库重开后可读。

当前界面的结果快照只服务本次查询。[保存搜索与查询图的约定](../adr/0184-search-history-is-session-only-and-durable-searches-are-explicit.md)由「智能筛选 → 保存当前搜索」实现。显式保存后，按当前库重新计算结果。库内例图须能确认版本，临时外部例图不得写入定义。

准备新模型、继续试算、核对差额或回到旧版本时，进入「查找方式与检索筛选」中的「图文覆盖与恢复」。先看当前服务空间和候选空间，再看各自的已存量和可查量。试算完成或总数相等都不足以切换。两边追平当前图片并复验后才可切换，回退相同。详见[空间切换与回退](../../src/main/retrieval-workspace/README.md#准备切换和回退图文空间)。

## 失败、取消与兼容保护

资料库变化时，[检索视图](../../src/renderer/components/library/canvas/useHostAssetSearch.ts)核对已加载的成员，移除已不可用的项，保留其余顺序。画布分开标注当前显示份数和上次查询总数。此时即使所有已载入项都已移除，也不能断定全库无匹配。用户重新查询后才采用最新总数和排序。见[连续操作回归](../../scripts/library-search-continuity.test.ts)。

文件夹/标签/颜色等硬条件在语义候选前过滤，异步后再核对生命周期/代际/权限。cursor有所有者/期限，旧查询不覆盖新代次；取消或失败时只保留能核对的快照。依赖失效时清除旧结果和游标，详见[例图来源与撤销](../../src/main/retrieval-workspace/README.md#例图来源与撤销)。有效无命中、索引等待、缺兼容模型和执行失败分别反馈。查询图由一文件一会话grant授予，不隐式收录或外发。

## 技术与平台边界

独立SigLIP2/Python执行与本地资源准入分别核对，不能用生成模型资格替代。Windows/macOS真实中英/混合/以图质量与规模证据独立；旧in-memory lexical-only说明不再代表当前单库链。

## 源码与详细机制

- [src/main/retrieval-workspace/retrieval-runtime.ts](../../src/main/retrieval-workspace/retrieval-runtime.ts)
- [src/shared/workflows/asset-discovery.workflow.ts](../../src/shared/workflows/asset-discovery.workflow.ts)
- [src/shared/client/workspace-client.ts](../../src/shared/client/workspace-client.ts)

## 验证与维护

识别文字字段只索引同一预览的[生效全文](../../src/main/ocr/README.md#全文补读和修订)。未确认的局部结果和修订草稿不参与检索。恢复识别结果后，重新查询按恢复值匹配。

评审文字检索回归时，对照 [verify-dam 样本与证据范围](../../.codex/skills/verify-dam/features/README.md)。按命中来源分别判断文件名、人工描述和 OCR。

以下是相关聚焦检查入口，按改动风险选择，不自动执行整组：

- `npm run test-asset-discovery-workflow`
- [双编码器隔离评估](../../src/main/retrieval-workspace/README.md#双编码器隔离评估)只读公开样本和明确给出的本机文件。它不更改安装、空间或启用状态。
- `npm run test-retrieval-comparison` 与 `npm run measure-retrieval-ranking` 检查[对照规则](../../src/main/retrieval-workspace/README.md#对照排序)及合成反例，不用于取得新模型资格。
- `npm run test-scoped-asset-reads`
- `npm run test-retrieval-space-migration`
- `npm run test-library-space-migration`

完整配置见[tests-map](../../.codeindex/tests-map.json)，实际命令以package.json/对应脚本为准。正式用户结果、保存重开、真实推理和原生专项按[真实验收](../agents/ui-ux-acceptance.md)；实际版本/缺口仅见[CURRENT-STATE](../handoff/CURRENT-STATE.md)，剩余责任见[主台账](../tasks/TASK-REGISTRY.md)。

改变这里的职责、接口、状态、运行路径、兼容或失败语义时同任务更新正文并描述前后行为；局部内部机制归源码旁README，运行证据归本任务报告，不在本页按日期追加PASS。
