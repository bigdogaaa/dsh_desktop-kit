# 可选的 Qwen SSH 连接

在仓库根目录按照[桌面安装说明](../README.md)安装。连接目标为一台 Linux 主机上监听回环端口的 OpenAI 兼容模型。主机需要 Python 3.9 以上版本，运行时仅使用标准库。桥接程序将请求处理器随 SSH 连接发给主机，无需在远端部署额外守护进程。

先在本机 OpenSSH 配置中设好别名，确认可以通过 `ssh -o BatchMode=yes model-server true` 连接。自定义的 SSH 端口和用户也写入 OpenSSH 配置。将下面的示例改成实际值，并在同一个 PowerShell 窗口启动。

```powershell
$dshHome = Join-Path $env:USERPROFILE '.dsh-kit'
npm run desktop -- --home $dshHome --qwen
$env:DSH_KIT_SSH_HOST = 'model-server'
$env:DSH_KIT_SSH_PORT = '8000'
$env:DSH_KIT_SSH_CREDENTIALS = '~/.config/model/credentials.env'
$env:DSH_KIT_SSH_PYTHON = 'python3'
$env:DSH_KIT_QWEN_MODEL = 'your-served-model-id'
.\start-dsh.cmd 'C:\path\to\DSH.exe' $dshHome
```

- `DSH_KIT_SSH_PORT` 是远端**模型的 HTTP 端口**。模型 ID 使用该服务 `/v1/models` 返回的值。
- `DSH_KIT_SSH_CREDENTIALS` 填远端已有的文件路径，支持绝对路径和 `~/`。文件应包含 `VLLM_API_KEY=...` 或 `API_KEY=...`，也支持单行密钥文件。省略路径时处理器从远端非交互 SSH 环境读取同名变量。密钥留在服务器，桌面进程只拿到本机回环桥的临时令牌。请勿将本地连接参数和密钥写入仓库。
- `DSH_KIT_SSH_PYTHON` 默认为 `python3`，也可使用远端虚拟环境解释器的绝对路径。

## 长会话

服务申报的上下文至少为 900,000 token 时启用长请求路径。主会话可复用 SSH 进程。连续请求只传变化的字节，服务转发前用 SHA-256 核对重组结果。图片按会话标识复用，只有服务明确报告图片缓存未命中时，才重新发送原图。模型推理所需的上下文、图像处理和前缀缓存仍由服务端负责。

`headers.mjs` 只为选定的本机桥标注请求用途和随机会话别名。原生自动审核请求单独发送并指定 JSON 格式，后端需支持结构化输出。若推理服务不支持 vLLM 的图片 UUID，可设 `DSH_QWEN_NATIVE_IMAGES=0`，改用远端 Linux 的临时共享内存缓存。完全关闭图片传输缓存可设 `DSH_QWEN_IMAGE_TRANSPORT_CACHE=0`。设置 `DSH_QWEN_DELTA=0` 只关闭差量传输。

## 离线测试

在仓库根目录运行 `node --test transport/*.test.mjs`。测试需本机 Python 3.9+，可用 `PYTHON` 指定可执行文件。测试使用模拟服务和合成数据，不连接真实 SSH 主机。
