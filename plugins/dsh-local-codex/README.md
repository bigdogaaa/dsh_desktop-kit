# DSH 本机 Codex

在 DSH 中委派单个文本任务给本机已安装的 Codex。Codex 使用本机账号和现有配置。DSH 的插件配置页可查询模型目录并为新委派设置模型、推理强度和权限。

当前支持 DSH `0.2.3-alpha.4`。需要 Node.js 24.22.3 或以上版本来构建，以及目标机器上已登录的 Codex。插件通过官方 `app-server --stdio` 启动临时会话。

## 构建与安装

在本插件目录运行以下命令。先在独立的桌面 Profile 中验证。

```powershell
npm ci --ignore-scripts --legacy-peer-deps
npm run build
npm test
npm pack --ignore-scripts
dsh plugin --profile <桌面配置名> add (Resolve-Path ./dsh-local-codex-0.1.0.tgz)
```

如果目标 Profile 启用了官方 Codex 子智能体，先在 DSH 插件页关闭该插件。两个插件使用同一 Provider 和工具名。重启后，在 **插件 → Codex 子智能体** 检查本机运行时与模型下拉框，再让 DSH 通过 `subagent_codex` 委派一个只读任务。已有 `subagent-codex` 配置项可继续使用。

通过 `dsh plugin --profile <桌面配置名> remove dsh-local-codex` 卸载。需要恢复官方实现时，在插件页重新启用它。

## 接入接口

Host 通过 Cordis Bundle 注册 DSH 的子智能体 Provider，复用原生委派工具和子进程服务。Client 使用 DSH 的插件配置插槽和表单服务。Host 与客户端共享 `codexCatalog/list` 的 Typert 描述，浏览器侧只读取 Codex 的运行时和模型信息。保留 [上游 MIT 许可](LICENSE)。
