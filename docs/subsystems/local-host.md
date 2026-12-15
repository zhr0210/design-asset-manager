# 应用Host与系统集成

本系统拥有可信进程、会话/命名通信、应用配置与关闭/退出、原生系统能力和跨应用文件交接。界面只表达意图；Library拥有持久业务内容，AI拥有执行编排，搜索拥有查询/索引。构建签名与发行流程见[开发交付指南](../platform/BUILD-AND-RELEASE.md)，不属于本运行系统。

## 按问题定位

| 问题 | 章节 | 协作方 |
| --- | --- | --- |
| 双端启动、角色与退出 | [进程与客户端](#clients) | [GUI](gui-shell.md) |
| 设置持久化、路径迁移、恢复协作 | [配置维护](#configuration) | [GUI设置](gui-shell.md#settings-ui)、[Library](library-lifecycle.md) |
| 视频helper、媒体读取、拖出/ZIP/接收 | [系统交接](#handoff) | [Library媒体](library-lifecycle.md#media)、GUI原生窗口 |

## 职责与状态权威

每个明确profile一个Host，应用配置/凭据/恢复归profile，业务内容归持锁Library。权限/角色/代际与真实资源生命周期不会因文档合并下放到Renderer或原生子进程。

## 正式入口与运行链

<a id="clients"></a>
### 进程、双客户端与生命周期

[启动入口](../../src/main/index.ts)并行准备设备观测和工作区。首个窗口无需等待硬件读数。仍须先建好存储、会话服务和通信处理器，失败时按原流程退出。涉及设备预算的工作继续等待[有效观测](ai-system.md#execution)。

[切库协调器](../../src/main/local-host/workspace-transitions.ts)在实际切库时合并重复的工作区刷新和各端助手通知。无论切换成功或失败，都在解除冻结后再通知读取。关闭旧工作窗产生的刷新由工作区统一处理。正式退出不再要求客户端读取。助手浮窗只接收所属会话的更新和面板操作，不能使用主窗口的完整客户端。模型核对在主工作区发起，Host 绑定发起端和请求编号，使用本机选择器和固定组件清单。客户端不能传文件路径或指定服务。切库和退出也排空[文件核对](../../src/main/assistant/assistant-models.ts)。见[窗口与会话](../../src/main/assistant/README.md)。

**职责与状态权威。** 同一明确profile的Electron Local Host拥有文件、SQLite、账号和执行。Desktop通过Preload/IPC，Browser通过本机HTTP/SSE进入同一命名业务处理器；两端共享React，关闭界面和退出Host不是同一动作。

页面/窗口组成、Client安装、连接校准与外壳参与退出的跨层链见[GUI系统说明](gui-shell.md)；本专题继续拥有Host生命周期/权限与传输边界，不把视觉规范搬进来。

**正式入口与运行链。** 普通start:desktop打开桌面，start:browser启动/连接同Host并打开一次性入口；既有会话校验后注册客户端和草稿参与者。业务从WorkspaceClient到Main注册，再到各领域拥有者。切库/退出由transition冻结、收集草稿、排空再撤权，页面不能单独判全局无未保存内容。

**失败、取消与兼容保护。** Origin/Host/CSRF、角色、文档身份和撤权均保留；unknown提交不自动重发。断连先拒绝写入，权威重读和UI校准后恢复。失败/未知flush保留草稿与窗口；通知失败不撤销已提交结果。浏览器不是任意路径/SQL/命令入口。

**技术与平台边界。** Electron负责平台生命周期/系统对话框。Browser UI结果不证明macOS/Windows窗口、钥匙串、安装器或拖放；profile仅是归属，不授予Agent读取秘密配置。

<a id="configuration"></a>
### 应用配置、路径与恢复协作

**职责与状态权威。** 全窗口/settings承载全局配置、AI与模型、维护和恢复；主页素材导航不在设置上方继续显示。profile设置/草稿归App，当前库内容归Library。旧DAM库通过独立只读工作区找回，不强行转换为Managed。

**正式入口与运行链。** 普通设置入口→分类页/表单→命名Client→可信Main→修订检查/原子保存→双端回读。路径迁移先plan/审查再执行，配置与实际库身份分别核对。收到的恢复草稿需显式采用/丢弃，不自动覆盖用户当前输入。

**失败、取消与兼容保护。** 分类转场保留未保存输入；旧响应/旧文档writer不覆盖新状态。未知提交显示固定指导并权威回读，不建议盲重发。选择器取消无副作用；退出/切库核对所有参与者，后台计数/空态不能掩盖真正错误。

图文覆盖、准备和切换由两端共用同一 Host。切换请求携带库身份、代次、目标空间和当次核对凭据。切换由 Host 核验并使旧分页失效。客户端按覆盖读取感知变化，详情见[检索空间](../../src/main/retrieval-workspace/README.md#准备切换和回退图文空间)。

[临时例图](../../src/main/retrieval-workspace/README.md#例图来源与撤销)在断连时即释放。桌面主文档被替换、渲染进程退出或窗口关闭时，同样撤销选择和旧查询。重连后沿用的草稿不得恢复外部例图。

局部补读的确认回执由发起客户端持有。仅原调用可获得本次临时文字。关闭工作窗口或撤销客户端权限时，释放未确认请求并取消该端的在途补读。文本修订通知只含库身份、代次和素材标识。详见[识别生命周期](../../src/main/ocr/README.md)。

**技术与平台边界。** 系统选择器、权限、路径根/链接和迁移适配按OS验证；Browser不能得到任意本机路径/命令。诊断输出非敏感摘要，不读完整配置、保险库、环境或内存转储。

设置的具体分类/外观/导航状态归[GUI](gui-shell.md#settings-ui)及[统一交互](../design/INTERACTIONS.md#workspace-应用页面导航)。移动数据/改路径不是单纯GUI布局任务，仍须Host计划/审查和Library身份验证。

<a id="handoff"></a>
### 平台媒体与文件交付

正式Copy/工作集→视频controller→平台解码helper与共享准入→保存请求/实际时间及完整PNG→限定媒体GET/HEAD/range；交付动作→验证当前成员/来源→生成独立副本或ZIP→系统拖放/默认应用→核对接收。工作集拖出还要对读[成员操作](../../src/main/work-mode/work-window-controller.ts)、[副本生命周期](../../src/main/work-mode/work-file-handoff.ts)和[来源与布局](../../src/main/work-mode/README.md)。

不以首帧冒充整段分析。范围请求在权限之后，非法或多 range 拒绝。取消保留已完成项，未确认 helper 退出保持占用。

工作集[批量交付和回执核对](../design/INTERACTIONS.md#工作模式里的批量交付)的页面状态由工作模式维护。恢复窗口布局只恢复呈现。重开或换库后用当前会话重验库代际、工作集成员、来源版本和文件授权。交付不移动或覆盖第三方源。`open-requested` 或拖动结束只证明发起，不能据此删除副本。核对目标软件实际收到的文件，原件交付对照内容摘要，派生件另验格式、来源和可编辑性。结果未知时保留已完成副本，清理还须核实归属与使用情况。

macOS AVFoundation与Windows Media Foundation是不同helper/资源绑定；只按已支持codec/旋转/大小/时长/分辨率接受。记录requested/actual时间，不为Mac写Windows方法标签；文件承诺来源数量未知时保持未确认。

媒体身份、参考帧与存储角色见[Library媒体记录](library-lifecycle.md#media)；窗口拖动/呈现见[GUI](gui-shell.md#reference-windows)。系统open请求、拖动结束与接收应用已取得文件各自证明。

## 失败、取消与兼容保护

助手推演按素材和字段分别保留[提示词与修改建议草稿](../../src/main/local-host/workspace-drafts.ts)。恢复草稿能找回输入、编辑基准和待核对的请求编号。送审票据只在原会话内有效，恢复后未确认的写入先查回执。需要重新送审时，草稿本身不能授权保存。详见[推演审阅与保存](../../src/main/assistant/README.md#推演审阅与保存)。

失效会话、错误角色/代际、断连/unknown提交、未确认flush与helper退出各拒绝其依赖操作；不得通过统一入口减少原来的权限、幂等、事务或进程收尾保证。分支具体约束在上述拥有者章节。

## 技术与平台边界

Electron/本机HTTP与Preload进入相同命名业务处理器，平台系统接口按实际OS验证；macOS原生和Windows资格不互代，Browser也不是任意SQL/文件/终端入口。

## 源码与详细机制

- [src/main/index.ts](../../src/main/index.ts)
- [src/main/local-host/README.md](../../src/main/local-host/README.md)
- [src/main/local-host/local-dam-server.ts](../../src/main/local-host/local-dam-server.ts)
- [src/main/local-host/workspace-transitions.ts](../../src/main/local-host/workspace-transitions.ts)
- [src/shared/client/workspace-client.ts](../../src/shared/client/workspace-client.ts)
- [src/preload/index.ts](../../src/preload/index.ts)
- [src/renderer/App.tsx](../../src/renderer/App.tsx)
- `npm run test-desktop-viewport-policy`
- `npm run test-app-navigation-workflow`
- `npm run test-electron-main-lifecycle-policy`
- `npm run test-work-frame-provenance`
- `npm run test-file-selection-bulk-ui`
- [src/renderer/routes/Settings.tsx](../../src/renderer/routes/Settings.tsx)
- [src/main/services/settings.service.ts](../../src/main/services/settings.service.ts)
- [src/main/ipc/settings.ipc.ts](../../src/main/ipc/settings.ipc.ts)
- [src/main/path-migration/path-migration-executor.ts](../../src/main/path-migration/path-migration-executor.ts)
- [src/main/local-host/workspace-drafts.ts](../../src/main/local-host/workspace-drafts.ts)
- [src/main/legacy-readonly-workspace/README.md](../../src/main/legacy-readonly-workspace/README.md)
- `npm run test-ai-backend-restoration`
- `npm run test-settings-compatibility`
- `npm run test-settings-migration`
- `npm run test-path-governance-docs`
- `node scripts/run-ts-test.mjs scripts/settings-service-defaults.test.ts`
- [src/main/work-mode/work-media-controller.ts](../../src/main/work-mode/work-media-controller.ts)
- [src/main/work-mode/work-media-storage.ts](../../src/main/work-mode/work-media-storage.ts)
- [src/main/work-mode/work-file-handoff.ts](../../src/main/work-mode/work-file-handoff.ts)
- [src/main/work-mode/macos-video-runtime.ts](../../src/main/work-mode/macos-video-runtime.ts)
- [src/main/work-mode/windows-video-runtime.ts](../../src/main/work-mode/windows-video-runtime.ts)
- [src/main/work-mode/media-response.ts](../../src/main/work-mode/media-response.ts)

## 验证与维护

按受影响通信/配置/退出/交付场景选择上述测试；实际命令以package.json为准，执行与结果分开。运行状态归CURRENT-STATE，权限/系统动作须实际端证明；[开发规范](../code-standards.md)规定审查保证，[真实验收](../agents/ui-ux-acceptance.md)规定产品证据。
