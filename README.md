# DSH Desktop Kit

## 使用原生桌面端和共享检索

保留原生 DSH Desktop、原有模型配置和本机插件。需要服务端搜索时，按 [共享检索接入说明](https://github.com/bigdogaaa/agent-infrastructure/blob/main/docs/dsh-native.md) 将 [SSH MCP 配置](https://github.com/bigdogaaa/agent-infrastructure/blob/main/clients/dsh-ssh.patch.yml) 合并到当前 DSH_HOME 的 `profiles/desktop/cordis.patch.yml`，替换 SSH 目标和服务端路径。请先备份原文件，避免覆盖已有设置。

完全退出桌面端后重新打开，用新会话核对 `mcp__research__web_search` 和 `mcp__research__open_page`。原生桌面继续处理本机文件、终端、Git 和 Office。无需安装远程桌面外壳或设备共享服务。回退时恢复补丁备份并重启。

给 Windows 上的 [DeepSeek Harness（DSH）桌面端](https://github.com/deepseek-ai/deepseek-harness) 安装工作区权限配置。仓库包含权限模块、安装脚本、启动脚本和 Qwen 接入示例。请先在目标机器安装 DSH 桌面端。原部署的 Qwen 服务、SSH 隧道和自动构建更新器需要独立配置。

## 插件架构

三个插件各自打包，由 DSH 按 Profile 加载。仓库里的 Qwen 示例和 Windows 启动脚本属于部署配置，不需要编进插件。

| 插件 | 职责和接入点 |
| --- | --- |
| [本机 Codex](plugins/dsh-local-codex/README.md) | 通过 DSH 子智能体服务注册 `subagent_codex`，通过插件配置页和 Typert API 读取本机 Codex 的模型列表。 |
| [工作区审批](plugins/dsh-workspace-approval/README.md) | 通过 DSH 审批接口处理可限定范围的工作区操作和文件导出。 |
| [插件安装审批](plugins/dsh-reviewed-install/README.md) | 复用 DSH 插件市场、安装器、`plugin_vet` 和 `dsh-auto-review`，负责对话内的第三方插件安装。 |

可以在同一个 Profile 组合三个插件，也可以分别安装和卸载。涉及 DSH API 的适配代码留在各自的插件内。安装前按各插件 README 核对兼容版本。此分支的首次部署可以用 `git clone --branch reviewed-install https://github.com/bigdogaaa/dsh_desktop-kit.git`。

## 在另一台 Windows 机器上安装

需要 Git、Node.js 24 和 DSH 桌面端。权限模块在 DSH `0.2.3-alpha.4` 的桌面运行环境中验证过。其他版本取决于 DSH 的审批接口和内置插件是否兼容。

在 PowerShell 中运行：

```powershell
git clone --branch reviewed-install https://github.com/bigdogaaa/dsh_desktop-kit.git
cd dsh_desktop-kit
node --test install.test.mjs

$dshHome = Join-Path $env:USERPROFILE '.dsh-kit'
$exportDir = Join-Path $env:USERPROFILE 'DSH Exports'
node .\install.mjs --home $dshHome --exports $exportDir
```

首次使用建议保留上面的独立配置目录 `.dsh-kit`。如果你省略 `--home`，安装器优先使用当前的 `DSH_HOME`，其次是 `~/.dsh`。省略 `--exports` 时使用所选配置目录下的 `local-exports`。

安装后从托盘完全退出原来的 DSH，把下面的 exe 路径换成这台机器上的实际路径，再启动：

```powershell
.\start-dsh.cmd 'C:\path\to\DSH.exe' $dshHome
```

独立配置首次启动时需要选择或配置模型。若要连接自己的 Qwen 服务，可以按下节操作。

## 恢复日常桌面菜单

上面的 `install.mjs` 只安装工作区权限配置和插件市场入口。Agent Teams、PPT 工作台、输入框模式切换，以及 Office 和 Mermaid 预览由各自的插件提供。要在另一台机器恢复这些入口，请使用与桌面启动器相同的 `DSH_HOME` 和 `desktop` Profile。

先用上面的启动命令打开一次桌面端，让它创建桌面配置，然后从托盘完全退出。使用 DSH `0.2.3-alpha.4` 的 CLI，在同一个 PowerShell 窗口安装以下固定版本。

```powershell
$env:DSH_HOME = $dshHome
dsh plugin --profile desktop add --save-exact `
  '@nanmicoder/dsh-agent-teams@0.1.32' `
  'dsh-ppt-maker@2.1.0' `
  '@copylee/dsh-office@1.2.2' `
  'dsh-mermaid@0.5.3' `
  'dsh-task-mode-switch@1.0.2' `
  '@deepseek-ai/dsh-office-frame-forwarding-bundle@0.2.3-alpha.4'
```

如果终端没有 `dsh`，可把上述命令的 `dsh` 换成 `npx --yes --package @deepseek-ai/dsh@0.2.3-alpha.4 dsh`。装完后用原来的 `start-dsh.cmd` 重新启动。

| 要找的入口 | 来源 |
| --- | --- |
| Agent Teams 协作面板 | `@nanmicoder/dsh-agent-teams` |
| 右侧 PPT 工作台 | `dsh-ppt-maker`，打开或创建 PPT 工程后查看 |
| 输入框模式切换和 AUTO | `dsh-task-mode-switch` |
| Office 文件和 Mermaid 图预览 | `@copylee/dsh-office`、DSH 原生 Office 预览 Bundle 和 `dsh-mermaid`，打开对应文件或图时显示 |
| 插件页里的 Codex 模型、强度和权限设置 | [本机 Codex 插件](plugins/dsh-local-codex/README.md)，需另外打包并加入同一个 `desktop` Profile |

如果已经装过某项，先在桌面「插件」页检查是否启用。若命令显示安装成功但桌面没变化，用 `dsh plugin --profile desktop list --depth 0` 检查插件是否装进了启动器正在使用的配置目录。

## 连接自己的 Qwen 服务

把 [Qwen 配置示例](config/qwen.patch.yml) 的内容合并到 `$dshHome\cordis.patch.yml`。如果文件已有同名 `id`，按项合并，避免重复添加。然后在**启动 DSH 的同一个 PowerShell 窗口**设置变量：

```powershell
$env:DSH_KIT_QWEN_BASE_URL = 'http://127.0.0.1:8000/v1'
$env:DSH_KIT_QWEN_MODEL = 'your-served-model-id'
$env:DSH_KIT_QWEN_CONTEXT = '32768'
$env:DSH_KIT_QWEN_API_KEY = Read-Host '输入模型服务 API Key' -MaskInput
.\start-dsh.cmd 'C:\path\to\DSH.exe' $dshHome
```

把 URL、模型 ID 和上下文长度都换成服务端实际值。若通过 SSH 隧道连接，先在目标机器建立隧道，再填隧道本地的 URL。示例把 DSH 的图片数量配置为最多 24 张，模型服务也需要支持这个数量。使用其他推理服务时，先确认它能接受 OpenAI 兼容的聊天请求和工具调用。普通模型响应和自动审核都走同一模型服务。

## 权限行为与自测

| 试什么 | 预期结果 |
| --- | --- |
| 让 DSH 读取当前工作区的一个文本文件 | 直接执行，工作区沙箱继续生效。 |
| 让 DSH 加载已经安装的技能，或搜索已配置的插件目录 | 直接调用 DSH 的查看工具。 |
| 明确让 DSH 把工作区里的 `sample.txt` 用 `export_file` 导出到配置的本机目录 | 边界审核通过后复制文件，无需点击。已有同名文件时保留原文件。PPT 也可用 `export_pptx`。 |
| 让 DSH **申请**安装一个第三方插件，然后在桌面审批卡里点「拒绝」 | 安装在你的决定前暂停。拒绝后不会安装。 |
| 让 DSH 发起全权限命令的申请 | 走桌面人工审批。可用无副作用的输出命令测试，并在卡片上点「拒绝」。 |

自动放行目前只覆盖代码可以限制范围的动作。模型审核支持 `inference-server`，如超时、格式错误或无法确认用户意图，仍由桌面审批处理。模型能力与上下文配置由你连接的服务决定。

## 更新与撤销

- 更新工具包时在仓库目录执行 `git pull --ff-only`，用原来的参数再跑一遍 `install.mjs`，然后完全退出并重启 DSH。脚本会更新自己管理的配置区块。
- 修改已有 `cordis.patch.yml` 前，脚本会在同目录生成备份。撤销时可恢复该备份，或只删除 `BEGIN dsh-desktop-kit` 与 `END dsh-desktop-kit` 之间的整个区块（含标记）。手工加进去的 Qwen 配置可单独移除。
- 发现旧版权限插件时，安装脚本会提示使用独立的 `DSH_HOME`，避免重复注册。

## 对话内插件安装审批

独立插件 [DSH Reviewed Install](plugins/dsh-reviewed-install/README.md) 接入 DSH 原生插件市场和安装流程。它用 `plugin_vet` 审查安装包，再用 `dsh-auto-review` 判断低风险安装是否符合用户的请求。审查有疑问或需要确认时转交 DSH 审批卡。
