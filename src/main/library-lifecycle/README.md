# 持锁资料库与Host维护

跨层职责与用户入口见[所属子系统](../../../docs/subsystems/library-lifecycle.md#library)。本文只解释局部当前机制；历史资格不在此累积，具体参数以当前源码/聚焦检查为准。

## 入口与拥有者

createActiveLibraryHost组合inspection、独占lease、私有SQLite、存储角色与path-free动作。createActiveLibrarySession将Capture与存储/连接不可拆分绑定；Main注册open/create、Asset/Tag、Copy/Preview/Trash与受控schema维护。

## 状态、提交与失败

runWhileHeld包住完整异步动作，失锁/代际/角色不符拒绝；authority变化由library-quiescence冻结/排空/撤权，shutdown持独立barrier。私有schema维护保留事务、备份、修订、幂等与committed-but-unacknowledged语义，settlement未知封存权威。Original/Preview/Variant分离，旧v3下载表仅兼容数据，不恢复执行器。

## Host-private schema maintenance

[`host-schema-maintenance.internal.ts`](host-schema-maintenance.internal.ts)的createHostSchemaMaintenance只在 Host 内组合固定维护意图。视觉文字首次修订在同一受保护事务中启用 v20 和写入修订，备份和重开按版本核对精确表结构。v20 延续 v19 的 SVG 收录与读取能力。普通无升级确认/拒绝仍走短事务，不扩大公共接口。

维护在Host生命周期队列上拒绝已有business hold，关闭普通及协调准入，allSettled排空在途快照，再进入实际runWhileHeld lease。版本相关备份、增长上限、事务/schema校验和领域hook顺序由写入拥有者保持；lease未完成或pragma恢复失败隔离Host，提交后的不确定ACK仍是已提交。只释放自身准入门，不释放其他持有者。

[助手推演来源](../../shared/contracts/creative-notes.contract.ts)保留原有 v21 记录。新登记的本机 Splash 组合额外记录发布方和仓库名，并保留实际档位、指纹和图序。来源由 Host 核准，不写本机路径。旧程序可能无法解释带有新来源的记录，需使用支持该格式的版本读取和修改。[合成库恢复测试](../../../scripts/creative-notes.test.ts)同时核对新旧两类来源。

首次确认保存助手推演时，Host 在进入写事务前复核原件，在同一事务内启用 v21、复核版本并写入推演与回执。图文覆盖率是定期读取的快照。请求先记住打开实例，再按生命周期队列顺序等待维护结束，最后通过常规准入和持锁检查读取。等待期间若关库或切库，原请求失效。该等待不占用维护需要排空的在途名额，也不适用于写入或重试。见[升级与关库交错回归](../../../scripts/creative-notes.test.ts)。

## 平台与保留接口

Windows本地NTFS/原生备份与macOS卷资格各有适配器。源码inspection上限、备份上限、实测规模是不同事实，具体数字和版本查当前实现与报告。LIBRARY-START保留planner/tracer局部接口，不把它当正式Host缺失；未来旧库formalization不由只读找回自动交付。

## 详细契约、来源与验证

[逐段技术契约](../../../docs/subsystems/library-lifecycle.md#library)保留命名接口/版本下的全部适用机制与保护。[迁移前完整技术/演进原文](../../../docs/history/documentation-rebuild-20261015/modules/src--main--library-lifecycle--README.md)保存全部细节、数字和当时上下文；其旧“当前/未验/禁用/下一步”只对应原日期，不能替代本页与实际源码。修改局部参数时精确查该来源及对应源码/测试，保留仍适用保护，不从摘要推导放宽。

实际命令见package.json、.codeindex/tests-map.json和子系统验证入口。用户功能按[真实验收](../../../docs/agents/ui-ux-acceptance.md)执行；UI/真实推理/原生/库资格分列，当前版本只见CURRENT-STATE，不把内部接线或本次重写当新PASS。

## 闭库备份与独立恢复

资料库记录当前服务的图文空间。改选设备上的模型不改库中服务空间，智能筛选检查该库实际仍可服务的运行器。切库和退出前中断未完成的切换与重建，待持有中的操作结算后关闭。核对、回退和派生索引重建见[图文空间迁移](../retrieval-workspace/README.md#准备切换和回退图文空间)。

相似推荐使用持锁库的读取生命周期，异步核对前后都检查智能筛选。它只返回同一端先前收到的首批图片之间的关系，边界见[相似推荐与分组](../retrieval-workspace/README.md#相似推荐与分组)。

临时外部例图的字节仅在 Host 处理，撤销信号也用于核对首批结果的推荐资格，两者均不写入资料库。相关授权、临时结果和持久向量的边界见[例图来源与撤销](../retrieval-workspace/README.md#例图来源与撤销)。

`closed-library-backup.ts` 在成功打开过的库关闭后重新取得独占租约，核对清单、SQLite、已提升素材的受管原件和预览、持久向量与空间契约。存在未处理的暂存、未完成候选或不兼容数据时拒绝宣称完整备份。原件摘要与原收录记录一致才可收录。每个对象、清单均核对摘要。恢复到全新目录并重新盘点，检查失败不覆盖已有目录。用户需另行打开恢复副本。未携带设备绑定、账户、模型制品、进程、未保存草稿与可重建文字/向量索引。升级前的单库数据库副本仍只用于对应升级步骤。
