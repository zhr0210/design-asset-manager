# 同名海报、工作集与整库恢复

## Sub-features

- 五张合成图，三个目录分别放同名 Tidal.png，另有近重复的 Proof 和无字 Blank。六月与七月主版本只有画面下部月份不同。离线流程另写人工描述，不测 OCR。
- 两端保留独立查找条件，共享已保存标签、笔记、工作集顺序。普通勾选的顺序与工作集编辑后的次序分别核对。
- 关库、备份、恢复到独立目录，核对源文件、原库和副本。浏览器下载后独立计算摘要。桌面准备副本不代表外部软件已读到。

## How to get to it (user POV)

从一端复制收录，通过人工描述找到七月版，跨查询勾选三张，加入工作集并调整顺序。另一端打开同一工作集。两端修改同一笔记，保存冲突后选择保留草稿并载入新版，核对两页再保存。进入工作集定位另一张，后退返回。回收时检查另一端旧交付引用消失，恢复后重新核对。关闭库后在资料库管理中备份、恢复副本，再明确打开副本。

## Driving it with Playwright

按技能启动与自检要求，从仓库根分别执行 `./.codex/skills/verify-dam/verify.mjs tidal` 和 `./.codex/skills/verify-dam/verify.mjs tidal-web`。前者桌面起步，后者浏览器起步。两次独立构建。运行器校验[具体步骤](../../../../scripts/verify-tidal-path.mjs)和产物摘要。定位证据后缀 july、selection-readback、revision-conflict、unavailable-reference、archive、restored、delivery 与 restored-edit。

安装版按[启动说明](../SKILL.md#核对已安装的-macos-副本)传入同一个应用和卷内归档摘要。可在 `tidal` 或 `tidal-web` 的全部参数后附加 `--idle-20m`。定位 Proof 后静置 20 分钟，读取实际间隔。每轮均须在后退后、点开选区清单前核对焦点落在「查看 Tidal」，再核对原选择顺序。检查 `result.json` 中的 `T06` 记录。

恢复后再打开工作集的“批量交付”。核对名单顺序 Proof、七月版 Tidal、Blank，两份隐藏项、来源提示和回执。对照 `delivery-list`、`delivery-results` 与 `received-zip`、`received-stitch`、`received-pdf`。浏览器实际下载后独立核对三份原件、归档成员、拼接像素及每页 PDF。PDF 逐页核验使用系统 Core Graphics 与本机 Swift。

如需复查设计软件接收，在运行命令时将 `DAM_VERIFY_INKSCAPE` 指向已经核实的本机 Inkscape.app 内 Contents/MacOS/inkscape 的绝对路径。仅对上述合成下载副本执行，使用隔离配置。核对 result.json 中的 `external editor reopened`、版本、逐页像素和诊断分类。未指定时跳过外部编辑器，不能从普通下载结果推断目标应用已收到。桌面本轮只准备副本。

## Gotchas

- 恢复库打开后，先在两端分别核对搜索框为空、已显示 5/5。第一端交付后，第二端可能提示内容已更新并保留原顺序。此时点「重新查询」，再核对 5/5 和交付清单。把这次重查计为手动刷新。
- `all` 仍只跑原有四条路径。新命令独立使用另一组样本。不要据此推出已测真实模型、安装包、系统拖出、默认应用或设计软件接收。
- 查询包含手动刷新。重复输入同一值可能已经显示结果，不能用这一轮作为新查找耗时。保留失败轮次、首个分歧、退出状态及清理结果。
- 整库备份只在闭库后开始，目标为全新目录。升级前的数据库副本不能替代它。设备模型、配置与派生索引不在整库备份内。
