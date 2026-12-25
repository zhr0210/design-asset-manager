---
name: verify-dam
description: "在 macOS 上验收 DAM 的 Electron 桌面与本机网页。复现建库收录、文字与缺模型检索、图片笔记、描述保存、助手、导航、断线恢复、比较和备份重开，或需要核对安装副本和留存双端回归证据时使用。"
---

# 验证 DAM

从仓库根目录开始。先运行 `doctor`，再按[功能地图](features/README.md)选择覆盖本次用户结果的命令。每条命令都启动独立的空配置并自动退出，不接管用户已开的应用或资料库。

`all` 仅覆盖收录、文字搜索、图片笔记和描述保存。[本机助手](features/assistant.md)、[导航和回收](features/navigation.md)、[断线恢复](features/reconnect.md)及地图里的其他专项须单独运行。若入口或文案变更，记录首次分歧，核实获批行为后更新操作并复跑。保留找对图、能返回、保存可读回和相邻素材未改等判据。

## Launch

- 使用包含原生源码的完整 Git 检出、macOS 图形会话、Xcode 命令行工具、Node.js 和 npm。需要本机已按锁文件准备好的 Electron、Playwright、sharp 和原生依赖。可用 `npm ci` 准备干净检出，注意它会重建 `node_modules` 并运行安装脚本，已有可用依赖时不要重装。浏览器优先用已安装的 Playwright Chromium，否则用 `/Applications/Google Chrome.app`。缺依赖时报告缺口，助手不负责安装或下载。
- 在本次验收命令中清除调试及 Node 模式变量。先执行 `env -u DEBUG -u PWDEBUG -u ELECTRON_RUN_AS_NODE ./.codex/skills/verify-dam/verify.mjs doctor`。出现 `READY dam-… desktop + browser` 才代表可操作。自检随后自动退出，等待 `PASS` 和退出码 0。每个功能命令都会在自己的实例上再次执行检查。
- 助手把本次工作区的构建输入复制到私有临时目录，复用仓库依赖，在副本内运行 `npm run build`。构建号来自该次产物。源码目录、已有 `out` 和工作树内生成的身份文件无需改写。不要在同一轮中改动输入、脚本或依赖。
- Playwright 启动普通 Electron 入口 `.`，传入本轮绝对 `--dam-profile`。设置中的“关于与帮助”必须显示本次版本号，版本元素的 data-profile 必须是 normal。通过“连接其他软件 → 准备浏览器入口”把本机一次性地址直接交给新建的无头浏览器，在同一 Host 上建立独立会话。不要复制地址到日志或复用上次连接。
- 两次运行分别拥有构建副本、HOME、配置、动态回环端口、浏览器上下文、素材和证据目录。一次运行里的两端共用同一 Host 和同一临时库。不要让另一个 Host 打开这个库。

### 核对已安装的 macOS 副本

默认命令从源码构建。要验收本轮从只读 DMG 复制到独立目录的应用，先从挂载卷取得 `Contents/Resources/app.asar` 的 SHA-256，卸载卷后执行下列命令。两个变量分别指向副本的绝对实际路径（以 `.app` 结尾）和卷内归档的 64 位小写摘要。不要用待验副本自身的摘要充当预期值。

```sh
./.codex/skills/verify-dam/verify.mjs doctor --installed "$DAM_APP" "$DMG_ASAR_SHA256"
```

通过后，把同一对参数附在功能名后。运行器跳过源码构建，在启动前核对路径、归档和构建号，再核对进程内的打包状态、可执行文件、应用路径、配置和 Host。结果中的 `revision` 记录运行器所在检出，安装件以 `installed` 及 `build` 为准。此检查不验证签名、公证、整套资源或系统默认安装位置。

## Doctor

启动与建立浏览器连接属于准备。`doctor` 在准备完成后只读核对当前实例。它比对启动回执、子进程 PID、构建号、版本、平台、应用目录及主进程、预载和界面入口摘要，用 `lsof` 确认回环监听者，核对 HOME、用户数据、会话、日志和崩溃目录归属。两端须读到同一构建，显示可用的“创建素材库”“打开已有素材库”，搜索禁用且没有旧卡片。

只运行自检不会生成样图或建库。遇到异常先查失败轮的 `result.json`，再用 `doctor` 复查新实例。自检通过不能替代失败的功能复验。不要另找未知端口或默认配置继续操作。

## Drive

按[功能索引](features/README.md)执行下面的命令。`all` 共用一座新库，单项命令按需重建前置条件。常规四条路径都通过可见控件操作，最后关闭并重新打开素材库。

- 用 `getByRole` 和准确名称定位。空库和工具栏的「添加素材」直接进入选择，桌面也可拖入。等四张卡片出现且图像解码成功后再检索。
- 数据准备只生成来源图片、合成视频与空目录。禁止用隐藏测试入口、注入状态、改路由、直调业务 IPC 或写库替代操作。只读检查文件、进程和图片解码应与用户动作分开。
- 缺种子、错误构建、预期元素或结果缺失均须失败。定位首个分歧，按原入口复跑。在[相应功能](features/README.md)的 Gotchas 记录新发现。未跑的入口保持未验。

## Evidence

终端第一行给出 `.scratch/verify-dam/` 下的独立目录。`result.json` 记录运行版本、输入与助手摘要、操作顺序、实际观察、原件核对、失败阶段及清理结果。按 `evidence` 中的同名编号对照 `.png` 和 `.aria.txt`，从动作前、确认或编辑、动作后一直核对到第二端和重开结果。截图看用户实际见到的内容，结构快照核对可访问名称。不把一次截图或请求成功当作保存证据。

- 收录后比较全部源文件和库内 Originals 的 SHA-256 集合。描述写入后以另一端搜索、双端关库重开和相邻素材未改为准。记录另一端是否自动同步。
- 分享前只选必要的非敏感证据。选择目录及一次性地址界面不截图。禁止附带浏览器会话、完整跟踪、库、凭据或私人路径。页面错误和非预期 HTTP 请求只记计数，覆盖限于已观察的页面，不据此承诺整个进程离线。
- 结论限于本地源码构建、普通临时配置、合成素材和实际操作的路径。安装包、Windows、真实用户资料、AI、系统跨应用交付、视觉品质和性能另验，遵循[项目验收规范](../../../docs/agents/ui-ux-acceptance.md)。

## Cleanup

正常结束保持浏览器连接，浏览器进入“打开设置 → 关于与帮助 → 退出整个 DAM → 保留草稿并退出 DAM”。等待自有 Host 以 0 退出，再关闭浏览器，移除临时构建、配置与库，重新计算证据文件摘要。`result.json` 中 `passed`、`cleanup.normalExit`、`hostStopped`、`browserStopped`、`tempRemoved` 应为真，`evidenceVerified` 等于证据组数。

需要中断时给当前助手一次 Ctrl+C，等它收尾。失败时只回收本次持有的进程，保留失败记录，强制退出不算正常通过。若清理失败，核实报告及终端中本次临时目录的归属和占用，未确认前保留目录，不按名称批量结束进程或删除通配目录。不要清除证据目录。

## Helpers

共用驱动为 [verify.mjs](verify.mjs)。保持上述环境变量未设置，按功能选择命令。

```sh
./.codex/skills/verify-dam/verify.mjs doctor
./.codex/skills/verify-dam/verify.mjs intake
./.codex/skills/verify-dam/verify.mjs search
./.codex/skills/verify-dam/verify.mjs notes
./.codex/skills/verify-dam/verify.mjs motion
./.codex/skills/verify-dam/verify.mjs welcome
./.codex/skills/verify-dam/verify.mjs vector
./.codex/skills/verify-dam/verify.mjs organization
./.codex/skills/verify-dam/verify.mjs background
./.codex/skills/verify-dam/verify.mjs transcription
./.codex/skills/verify-dam/verify.mjs caption
./.codex/skills/verify-dam/verify.mjs all
./.codex/skills/verify-dam/verify.mjs navigation
./.codex/skills/verify-dam/verify.mjs reconnect
./.codex/skills/verify-dam/verify.mjs assistant
./.codex/skills/verify-dam/verify.mjs tidal
./.codex/skills/verify-dam/verify.mjs tidal-web
```

`0` 表示所选路径和清理均通过，`1` 表示失败或中断，`2` 表示用法或平台条件不符。开始前就失败时可能没有运行报告，应同时保留脱敏后的终端原因。
