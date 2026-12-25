# 断线保存智能筛选和重启

提交前断线时用户能保留输入，在恢复后主动保存，并在新会话读回。

## Sub-features

- `offline` 暂存失败时保留输入，检查另一端没有新增。
- `retry` 同页恢复后明确提交一次。
- `restart` 新客户端重新打开库，旧标签保持断开。

## How to get to it (user POV)

- 网页搜索 `tidal-june`，点「筛选 → 已保存的搜索 → 保存当前搜索」。
- 桌面从设置退出整个 DAM，重启后通过「准备浏览器入口」建立新连接，再选「打开已有素材库」。

## Driving it with Playwright

Preconditions: [四图收录](intake.md)完成，使用本次新建的浏览器上下文和临时库。

`./.codex/skills/verify-dam/verify.mjs reconnect`

- **断线**　名称填「六月核对」，出现升级提示时明确确认。在点击「保存智能筛选」前将该测试浏览器设为离线。检查 `offline-draft` 明示草稿暂存失败且尚未发送。
- **恢复**　恢复网络并等状态校准结束。确认同一页输入保留，桌面没有该筛选。网页手动保存一次，核对 `reconnected` 与桌面列表。
- **重启**　保留旧标签退出 Host。对照 `host-stopped`、两端 `confirmed-after-restart` 和 `previous-host-disconnected`。新会话打开筛选仅命中六月版，旧标签仍断开。

## Gotchas

浏览器离线模拟可能保留原事件流。这里只覆盖提交前断线和正常退出重启，不能推断提交后丢回执、物理断网或断电恢复。
