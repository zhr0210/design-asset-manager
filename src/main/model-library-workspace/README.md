# 模型下载与官方目录

本机需要的模型由[本机推理](../local-inference/local-inference.ts)一键安装，见 [ADR 0500](../../../docs/adr/0500-required-local-models-install-with-one-click.md)。旧的模型管理和 Qwen3-VL 运行方式已按 [ADR 0501](../../../docs/adr/0501-remove-retired-runtime-code.md) 删除，已下载的旧模型文件仍在磁盘上，应用不自动清理。

## 境内来源

模型下载只使用中国境内来源。`china-model-mirror.ts` 限定 ModelScope 的 HTTPS 地址。`electron-public-model-network.ts` 逐跳检查，Hugging Face、hf-mirror、国际 CDN 和回跳均拒绝，没有国际源回退。llama.cpp 运行包来自 GitHub，使用单独的地址检查。

`model-file-transfer.ts` 支持按范围恢复，完整长度和哈希核对后才算完成，不执行仓库里的 Python、pickle 或自定义代码。

## 官方签名目录

`official-model-catalog*` 和 `model-library-workspace*.ts` 属于维护者签名目录，保留其独立状态，不授予安装或运行资格。

聚焦验证：`china-model-mirror`、`public-model-download`、`managed-gguf-package`、`local-inference`。
