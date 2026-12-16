# 核对本机助手的附件和草稿

桌面浮窗与网页面板各自保留待问的问题和图序。空配置下能审阅附件，不能发送。

## Sub-features

- `attach` 从勾选区打开浮窗，置顶再收起。
- `order` 在网页调整图序，快捷键重开，往返设置。
- `clear` 取消或确认清空，关库后释放会话。

## How to get to it (user POV)

- 两端勾选七月版和 ember。桌面点「附到本机助手」，网页点「打开本机助手」。
- 网页在勾选框按 Ctrl+Shift+句号重新打开。两端从助手进入「模型设置」。

## Driving it with Playwright

Preconditions: [四图收录](intake.md)完成，临时配置没有启用本机助手模型。

`./.codex/skills/verify-dam/verify.mjs assistant`

- 双端勾选七月样图、Ember。记录「附到本机助手」与右上「打开本机助手」的命中面、与其他入口和卡片画面的交叠。两种入口均须可见且无遮挡。
- 桌面从选区唤起，检查可移动、调整大小、置顶与取消置顶。核对七月版、ember 的顺序。模型未就绪时仍可输入问题，「发送问题」须禁用。收起后检查焦点回原入口。
- 网页从右上进入。检查页面内有同一套附件操作，问题和顺序与桌面互不影响。前移第二张后按 Esc 收起。改变选区后，在勾选框上按 Ctrl + Shift + 句号重开，原附件保持不变。从设置返回重开，核对问题与修改后的图序。试移除、取消清空、确认清空。
- 两端分别在助手中打开「模型设置」，核对 21 档、UD-IQ2_S 的发布方、PLE、投影和草稿模型清单。查看 `assistant-configuration` 和 `assistant-components`，检查展开无越界、未启用提示、返回后各自的问题和图序。该操作不读取个人目录或启动模型。
- 桌面重开核对未发送的问题。关库再打开，旧窗销毁，网页开启空会话。验证原件摘要、正常退出和证据清理。

## Gotchas

查看当轮 `result.json`、`assistant-entry`、`assistant-pinned`、`assistant-reordered` 、`assistant-after-settings` 和 `assistant-fresh` 的画面与可访问性快照。真人发现率和真实误触率须另测。该路径只检查无合格模型时的正式行为，不注入测试答复，不签发读图资格。
