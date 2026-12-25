# 重模型运行在用户自己的主机，经私有接口接入

status: accepted

2026-12-24，用户指定模型部署在主机端并通过接口接入。

DAM 可以连接一台由用户自己管理的推理主机，由它提供标签、描述、画面文字、画面含义和助手。MiniCPM-V 4.7 1B 与 EmbeddingGemma 2 只做后台分析和查找，Qwen4-35B-A3B 只做助手。主机用一个网关和一把密钥对外，模型按需启动。

不让运行 DAM 的设备各自装齐模型，因为助手模型单独就需要约 22 GiB 内存。也不把这台主机当作云服务：没有费用，处理位置明确写为“你的推理主机”。代价是预览图和文字会离开本机，所以首次连接必须说明发送内容并由用户确认；明文 HTTP 只允许字面私有地址；主机更换模型后必须重新确认。

本机运行仍然保留。没有主机时，收录、文字查找、整理和导出照常可用，画面含义可用本机备选模型（现由 [0500](0500-required-local-models-install-with-one-click.md) 的一键安装提供，见 [0501](0501-remove-retired-runtime-code.md)）。此决定补充 [0491](0491-local-clients-share-one-host-and-product-workspace.md) 与 [0492](0492-host-resource-coordination-keeps-runtime-allocators-owned.md)，不改变 Host 对素材库的唯一写入权。
