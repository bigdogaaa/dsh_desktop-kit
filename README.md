# Codex Agent + Qwen

这个分支提供 Windows 上的 Codex CLI 启动器，以及可选的 T3 Code 桌面端和原版 Context Attachment Manager。Codex 负责工具调用与工作区沙箱，Qwen 由你自己的 vLLM 服务提供。此处的安装命令下载并校验固定版本的上游二进制。DSH 权限工具包见 [master 分支](https://github.com/bigdogaaa/dsh_desktop-kit/tree/master)。

## 1. 拉取并配置模型服务

准备 Git、Node.js 24、Windows OpenSSH，以及能在服务器运行 `python3` 的 SSH 账号。T3 安装包适用于 Windows x64，Codex CLI 安装器支持 Windows x64 和 ARM64。vLLM 要提供 OpenAI 兼容的 `/v1/models` 和 `/v1/responses`，并支持所用模型的工具调用。图片任务还需要模型和服务端都支持视觉输入。

```powershell
git clone --branch codex-agent --single-branch https://github.com/bigdogaaa/dsh_desktop-kit.git
cd dsh_desktop-kit

# 替换为你自己的值，在同一个 PowerShell 窗口启动。
$env:CODEX_AGENT_SSH_HOST = 'my-vllm-host'
$env:CODEX_AGENT_MODEL_PORT = '8000'
$env:CODEX_AGENT_MODEL = 'your-served-model-id'
$env:CODEX_AGENT_SERVER_KEY_FILE = '/path/to/credentials.env'

ssh -o BatchMode=yes $env:CODEX_AGENT_SSH_HOST 'python3 --version'
```

在 Windows 的 SSH 配置里定义自己的服务器别名。服务器上的凭据文件应能被对应 SSH 账号读取，其中包含 `VLLM_API_KEY` 或 `API_KEY`。启动器在远端读取它，密钥留在服务器。工作区内容和工具结果会按任务需要发送到这台模型服务器。

## 2. 安装和启动 Codex Agent

```powershell
node .\codex-agent\launch.mjs install
node .\codex-agent\launch.mjs check
node .\codex-agent\launch.mjs chat "D:\YourProject"
```

`install` 下载并校验官方 Codex CLI 0.174.0。`check` 实际发送一次流式 Responses 请求，输出模型 ID 和服务端提供的上下文窗口。若已有独立的 Codex 二进制，可用 `CODEX_AGENT_BIN` 指定完整路径。会话保存在 `codex-agent/.state/home`，可用 `CODEX_AGENT_HOME` 指定别处。

```powershell
node .\codex-agent\launch.mjs exec -C "D:\YourProject" --json "找出项目的测试入口"
node .\codex-agent\launch.mjs resume "D:\YourProject"
```

交互模式允许在工作区写文件，越界时请求审批。批处理模式使用工作区沙箱，遇到需要审批的操作会返回错误。也可以从设置好环境变量的窗口运行 `codex-agent\Open-Codex-Qwen.cmd`。

## 3. 可选的 T3 Code 和压缩插件

继续在已配置 Qwen 的 PowerShell 窗口执行：

```powershell
node .\t3-code\launch.mjs install
node .\t3-code\launch.mjs install-cam
.\t3-code\Open-T3-Qwen.cmd "D:\YourProject"
```

- `install` 安装固定版本的 T3 Code 0.1.14 和 Codex CLI。只用终端时可以跳过这一节。
- `install-cam` 调用官方发布的原版 Context Attachment Manager 0.14.0 安装命令，只使用 T3 自己的 Codex 配置。运行它之前请退出 T3。插件使用本机端口 17941 和 17942。若被占用，在安装和启动前都设置同一个 `T3_CAM_PORT`，并留出该端口和紧接的下一个端口。
- T3 里选择 **Qwen SSH**，权限模式默认是 **Supervised**。启动器会在每次建立新的 SSH 连接后调用插件的原版配置命令，保持新连接经过插件。保留启动窗口，退出 T3 后启动器会关闭本次 SSH 桥接。

测试方法是在同一会话分几轮让 `view_image` 读取超过 24 张图，再执行 `/compact`，然后明确要求用 `cam_view_image` 回读第一张原图。插件会为早先轮次的图片保留可回取的引用。单次请求可用多少张新图仍由 vLLM 决定。

启动器不随仓库分发模型、二进制、SSH 配置、个人插件状态或会话。当前使用的上游版本见 [Codex](https://github.com/openai/codex/releases/tag/rust-v0.174.0)、[T3 Code](https://github.com/pingdotgg/t3code/releases/tag/v0.1.14) 和 [Context Attachment Manager](https://github.com/chipfighter/context-attachment-manager/releases/tag/v0.14.0)。
