# 专注查看与返回

从画布打开六月版大图，切到七月版，再回到原来的素材列表。

## Sub-features

- `details` 从素材详情预览进入。
- `double-click` 直接双击卡片进入。
- `space` 从有焦点的卡片按空格进入。
- `switch-return` 在画廊切图并用两种方式退出。

## How to get to it (user POV)

- 单击“查看 tidal-june”，在“素材详情”点“专注查看”。此区域的可访问名称是“素材详细分析”。
- 双击“查看 tidal-june”，或在这张卡片的查看按钮有焦点时按空格。
- 在“专注图片画廊”点“切换到 tidal-july”。按 Escape 或点“关闭专注模式”回到画布。

## Driving it with Playwright

Preconditions: 执行 `./.codex/skills/verify-dam/verify.mjs focus`。命令先[建库收录](intake.md)，两端都有 4/4 张图片且没有筛选。以下三个入口都在桌面和浏览器分别执行。

- **详情**　按第一条入口打开对话框“专注模式”，核对 `details-june` 中对话框内的六月图已解码。点击七月缩略图，核对 `details-july`，按 Escape。
- **双击**　双击六月卡片，核对 `double-click-june`。切到七月，核对 `double-click-july` 后点“关闭专注模式”。
- **空格**　焦点在“查看 tidal-june”时按 Space。核对 `space-june`，切到七月核对 `space-july`，按 Escape。
- **返回**　每次都等专注对话框消失，若详情仍开着就关闭。对照该入口的 `before` 和 `returned`，应再次看到原来四张可解码的缩略图。未检查排序与滚动位置。

## Gotchas

- 背景画布仍有同名图片。核对“专注模式”内大图的名称、解码状态和截图中大图中心的颜色。`result.json` 的 `focused image center RGB` 记录源色与实测值。两张纯色样图的绿色通道相差 24，每通道允许偏差 8，给 JPEG 和渲染取整留余量，仍可区分两图。这个检查只用于辨别样图，不能据此验收色彩精度。
- 样本缺图、图片解码失败、对话框未关闭都要报失败。不要用加载占位图或固定等待代替。
- 本路径覆盖工作区画布。在工作窗口、视频或笔记编辑中，空格和退出键有其他用途。这里不验证那些入口、画布缩放精度或退出后的键盘焦点位置。
