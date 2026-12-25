# 构建、打包、签名与发行

本页是开发/交付指南或产品范围说明，不是软件运行子系统；产品目标、当前实现与运行验收分别维护。软件结构见[五个子系统](../subsystems/README.md)。

## 职责与状态权威

构建规则拥有Worker/本地import/原生资源的产物闭包，平台adapter拥有OS行为，发布门管理签名候选/证据，不授予库操作或新资料/费用权限。package.json是实际命令入口。

## 正式入口与运行链

锁定依赖→平台原生构建/校验→electron-vite主/预加载/共享UI→资源复制/身份生成→本地候选→对应平台打包→独立安装/签名/更新/发布证据。Pi与Swift/C++资源由自己的生成/seal清单进入产品，不从开发目录侥幸读取。

[ADR 0495](../adr/0495-retire-focus-and-work-sets.md) 后不再构建或打包集合悬浮窗、专用预载与原生 Shelf。macOS 的视频解码和进程内存采样仍需要平台运行时。单素材卡片及其预载入口已按 [ADR 0499](../adr/0499-first-start-guides-and-everyday-actions-run-directly.md) 移除。

Pi 依赖在安装包中省去 TypeScript 源码、类型声明和源码映射。保留完整的原始封印，安装版按[固定的分发范围](../../pi-runtime/README.md#准备和完整性)核对实际目录和逐文件摘要。改动复制规则后，应从卷外安装目录运行受控服务，验证首次调用和重启。启动耗时区分首次使用新安装目录、原安装目录换全新配置和已有配置重启。

macOS 安装验收从只读挂载卷记录 DMG 和应用归档摘要，复制到独立目录、卸载卷，再用 [verify-dam 的安装入口](../../.codex/skills/verify-dam/SKILL.md#核对已安装的-macos-副本)启动。运行器用锁定的开发依赖 `@electron/asar` 从归档读取构建号及版本，核对运行中的可执行文件、归档、配置和 Host 身份。默认源码验收只证明开发构建。启动计时从调用 Electron 启动器到「打开已有素材库」按钮通过可操作检查，包含自动化连接开销，不含构建、安装、浏览器连接和后续开库。

没有签名身份时，打包后用 [adhoc-sign.mjs](../../scripts/adhoc-sign.mjs) 为 macOS 应用补上临时封印，避免下载后被系统判为已损坏。它不代表开发者身份，也没有公证，首次打开仍需用户在系统设置中允许。每次打包的封印不同，因此更新后第一次读取已保存的密钥时，系统会要求授权一次，在此之前窗口不会出现；使用正式开发者证书签名才能免去。安装冒烟会核对封印。

macOS 按主程序的 UUID 记住「本地网络」权限，而同一版 Electron 打出的应用 UUID 都相同，用户的允许会记到别的应用上，DAM 则不再询问、直接被拒。[after-pack.mjs](../../scripts/after-pack.mjs) 在签名前按应用 ID 写入 DAM 自己的 UUID，正式签名和本地安装包都适用；同一架构的各次构建取值相同。安装冒烟会核对它。开发构建仍使用 Electron 自己的身份。

应用图标由 [icon.svg](../../build/icon/icon.svg) 经 `node scripts/make-app-icon.mjs` 生成，改图后在 macOS 上重跑并一起提交。electron-builder 自动取用 `build/icon.icns` 与 `build/icon.ico`。它们供本地安装包使用；正式发布仍须有人批准图标并填写 `release-branding.json`。

## 失败、取消与兼容保护

声明版本、锁版本、实际依赖与受测产物分清；缺资源/签名/信任输入明确拒绝。不能手工改摘要伪造闭包或把本地tag当发布成功。CI/交叉编译只证明各自检查，安装、系统权限/凭据、真实模型必须独立证据。

## 技术与平台边界

Windows NSIS/原生DLL/Media Foundation与macOS DMG/helper/AppKit/签名公证分别验证；Linux/WSL不替代Windows。四份既有CI复用，不为对齐Magpie文件名造Docker/Makefile或公开预览托管。

## 源码与详细机制

- [src/main/platform/path-resolver.ts](../../src/main/platform/path-resolver.ts)
- [src/main/packaging/release-flow-governance.ts](../../src/main/packaging/release-flow-governance.ts)
- [scripts/run-electron-builder.mjs](../../scripts/run-electron-builder.mjs)
- [package.json](../../package.json)
- [.github/workflows/cross-platform-governance.yml](../../.github/workflows/cross-platform-governance.yml)
- [.github/workflows/macos-package-artifact.yml](../../.github/workflows/macos-package-artifact.yml)
- [.github/workflows/release-packaging-dry-run.yml](../../.github/workflows/release-packaging-dry-run.yml)
- [.github/workflows/release-signed-candidate.yml](../../.github/workflows/release-signed-candidate.yml)

## 验证与维护

以下是相关聚焦检查入口，按改动风险选择，不自动执行整组：

- `npm run test-release-flow-governance`
- `npm run test-release-candidate-governance`
- `npm run test-release-checksums`
- `npm run test-package-smoke`
- `npm run test-release-update-metadata`

完整配置见[tests-map](../../.codeindex/tests-map.json)，实际命令以package.json/对应脚本为准。正式用户结果、保存重开、真实推理和原生专项按[真实验收](../agents/ui-ux-acceptance.md)；实际版本/缺口仅见[CURRENT-STATE](../handoff/CURRENT-STATE.md)，剩余责任见[主台账](../tasks/TASK-REGISTRY.md)。

改变这里的职责、接口、状态、运行路径、兼容或失败语义时同任务更新正文并描述前后行为；局部内部机制归源码旁README，运行证据归本任务报告，不在本页按日期追加PASS。
