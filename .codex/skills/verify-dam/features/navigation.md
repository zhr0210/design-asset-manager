# 导航和回收后的查询计数

用户按设置里的快捷键切换视图，能分辨上次查询与当前可见的素材数量。

## Sub-features

- `rail` 开库前后验证两端的设置说明和键盘反馈。
- `snapshot` 回收唯一命中，再恢复并重新查找。

## How to get to it (user POV)

- 「打开设置 → 外观与操作」和「快捷键」，再点「返回素材工作区」。
- 左侧「工作区导航」从「全部」开始，Tab 定位，Enter 选择「文件夹」和「回收站」。

## Driving it with Playwright

Preconditions: 两端先从空工作区开始，驱动随后完成[收录](intake.md)。

`./.codex/skills/verify-dam/verify.mjs navigation`

- **切换**　核对 `empty-shortcuts`、`empty-trash`、`shortcuts`、`trash`。每次焦点落在预期按钮，Enter 后选中。报告分别记录驱动总耗时、按键到选中和两帧等待。
- **回收**　双端查 `meadow`，桌面确认「移到回收站」。网页 `recycled-snapshot` 显示当前 0 份、上次 1 份。点击「重新查询」后才出现无匹配。
- **恢复**　桌面从回收站恢复。网页 `restored-snapshot` 不再断言无匹配。点「重新查询」，`restored-hit` 唯一命中 meadow。

## Gotchas

启动从发起 Electron 启动计到「打开已有素材库」通过试点击，分段记录连接、首窗、可见和试点击等待。首次启动与同配置重启分开统计，新配置不代表操作系统已清除缓存。

导航总耗时从驱动发出 Enter 到确认选中并等待两帧。页面收到按键至 aria-pressed 更新和两帧回调用于定位等待，不能证明显示器的实际呈现时间。旧查询总数不能当作最新总数，重查前后须分别核对。
