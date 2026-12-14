# 本机助手入口与收起

在 macOS 上先运行 `./.codex/skills/verify-dam/verify.mjs doctor`，通过后运行 `./.codex/skills/verify-dam/verify.mjs assistant`。使用空配置、四张合成图、同一 Host 的两个独立客户端。常规 `all` 不覆盖本项。

- 双端勾选七月样图、Ember。记录「附到本机助手」与右上「打开本机助手」的命中面、与其他入口和卡片画面的交叠。两种入口均须可见且无遮挡。
- 桌面从选区唤起，检查可移动、调整大小、置顶与取消置顶。未就绪时显示本机模型原因，仍可核对图片、版本和问题，不能发送。收起后检查焦点回原入口。
- 网页从右上进入。检查页面内有同一套附件操作，问题和顺序与桌面互不影响。前移第二张后按 Esc 收起。改变选区后，在勾选框上按 Ctrl + Shift + 句号重开，原附件保持不变。从设置返回重开，核对问题与修改后的图序。试移除、取消清空、确认清空。
- 两端分别在助手中打开「模型设置」，核对 21 档、UD-IQ2_S 的发布方、PLE、投影和草稿模型清单。查看 `assistant-configuration` 和 `assistant-components`，检查展开无越界、未启用提示、返回后各自的问题和图序。该操作不读取个人目录或启动模型。
- 桌面重开核对未发送的问题。关库再打开，旧窗销毁，网页开启空会话。验证原件摘要、正常退出和证据清理。

查看当轮 `result.json`、`assistant-entry`、`assistant-pinned`、`assistant-reordered` 、`assistant-after-settings` 和 `assistant-fresh` 的画面与可访问性快照。真人发现率和真实误触率须另测。该路径只检查无合格模型时的正式行为，不注入测试答复，不签发读图资格。
