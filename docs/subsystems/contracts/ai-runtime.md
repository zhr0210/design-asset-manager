# ai-runtime：接口、状态与兼容细节

本页从模块原说明提炼技术契约，逐段身份见[映射](../../checkpoints/documentation-rebuild-20261015/module-migration.json)。当前入口/拥有者以[ai-runtime](../ai-runtime.md)和实际源码为准。

这些条款按其命名接口、schema/协议版本及平台条件适用；**旧“尚未接线/未运行/当时仅”等来源语句不是今日交付事实，也不要求恢复退休通道。** 旧数值的具体适用版本需核对当前实现；不能从摘要放宽数据/权限/取消保证。来源冲突按已确认的新契约精确替代范围处理。原始日期和验收全文保留在before.zip及历史模块快照，当前资格仅归CURRENT-STATE。

## 详细机制

<a id="p-002"></a>

<a id="p-003"></a>

<a id="p-004"></a>

本机安装使用固定的 llama.cpp Mac 包，完整 SHA/有界 tar 检查后把受支持的 dylib 别名转换为普通文件。Apple Silicon Metal 方案只计同一 RAM 池；驱动/设备/采样未知不批准新 GPU 方案。Mac 自有子进程使用 source-bound libproc helper 读取创建身份、physical footprint 与 lifetime peak，仍仅以实际 close 释放许可。

<a id="p-005"></a>

Python 绑定保留 venv 入口，不解析成丢失环境的系统解释器；从 pyvenv/version 选择实际 site-packages。Mac 正式选择器选择可信环境根后由 Main 拼接 bin/python3，避免通用文件选择器丢失符号链接入口。Worker 的 POSIX 峰值使用真实 getrusage，Darwin bytes/Linux KiB 分别转换。

<a id="p-007"></a>

---

<a id="p-009"></a>

<a id="p-010"></a>

<a id="p-011"></a>

<a id="p-012"></a>

<a id="p-013"></a>

`python-environment-binding.ts` 核对已安装依赖，供本机文字识别使用。

<a id="p-015"></a>

<a id="p-017"></a>

<a id="p-019"></a>

<a id="p-021"></a>

<a id="p-022"></a>

旧的分支证据、探针、Runtime 通道和受管 Qwen3-VL 进程已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除，对应条款不再适用。原文见 Git 历史。
