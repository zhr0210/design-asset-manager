# DAM 推理主机

在一台 Apple 芯片的 Mac 上，用一个地址和一把密钥提供 DAM 需要的三类模型。DAM 一侧见[推理主机连接](../src/main/inference-host/README.md)。

| 角色 | 模型 | 用途 | 预留内存 |
| --- | --- | --- | --- |
| `analysis` | MiniCPM-V 4.7 1B（F16） | 标签、描述、画面文字 | 6 GiB |
| `embeddings` | EmbeddingGemma 2 | 文字与图片的含义向量 | 4 GiB |
| `assistant` | Qwen4-35B-A3B UD 量化，Splash 运行 | 助手 | 22 GiB |

只需要标签和搜索时，不必手动部署：在 DAM 里点[一键安装](../src/main/local-inference/README.md)，应用会在本机运行同一个网关。

`setup.mjs` 只使用主机上已有的模型文件和引擎，不下载。它核对文件并写出 `config.json` 和启动项，最后打印启动与停止命令：

```sh
node setup.mjs --key-sha256 <访问密钥的 SHA-256> --assistant <GGUF 文件夹> --listen 192.168.64.1
```

- 模型按需启动，闲置后退出：助手 10 分钟，标签与描述 15 分钟，查找模型 1 小时。查找模型启动慢，每次查找都要用，所以留得久一些，其间约占 3.3 GB；其他模型内存不够时它会先退出。启动前核对可用内存，不够时回答 `HOST_MEMORY_LOW`，不挤占其他程序。
- 模型进程只在私有套接字或标准输入输出上通信，网络上只有网关。`embeddings` 默认由 Python 进程提供；配置 `transport: "http"` 时改用 llama-server。
- `listen` 必须是一个具体地址。连接是明文 HTTP，只在可信的私有网络或虚拟机网桥上使用；跨网络时在前面加 HTTPS 或 SSH 隧道。
- 主机重启后是否自动运行取决于启动项是否放在 `~/Library/LaunchAgents`。脚本不会自行安装，需要时由你复制过去。

接口：`GET /v1/dam/status`、`POST /v1/chat/completions`、`POST /v1/embeddings`，都要求 `Authorization: Bearer`。
