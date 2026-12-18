# DSH Desktop Kit

[维护交接与测试记录](HANDOFF.md) 涵盖 Qwen 推理档位、审批迁移、Codex 子智能体取舍和 Windows 电脑操作性能排查。

在另一台 Windows 机器恢复 [DSH 原生桌面端](https://github.com/deepseek-ai/deepseek-harness) 的日常插件、菜单和长任务能力。完整安装会准备 13 个桌面组件包，另外加载本仓库的上下文预览、循环提醒和任务分工。可选用现有模型、直连 Qwen 或通过 SSH 连接 Qwen。

## 首次安装

**另一台 Windows x64 机器要恢复本机的全部插件能力，请使用 `master` 分支。** 常规安装命令见下方。要同时启用 Qwen 和 Windows 电脑操作，请把最后一行换成 `npm run desktop -- --home $dshHome --qwen --computer-use`。安装后按[SSH 连接步骤](transport/README.md)配置现有模型服务器，再启动桌面端。

完整配置含 13 个基础组件包和可选的第 14 个电脑操作组件。安装器会从 npm 获取同版本的 Windows 助手并校验完整性。目标机需要 Windows 自带的 `tar.exe`。首次操作应用仍需在 DSH 内授权。安装器不会复制原机器的账号、私钥、会话、已批准命令或应用授权。另需安装 Chrome 和已登录的本机 Codex。首次打开如有引导，请保留开发者工具和详细用量显示。

使用 **Node.js 24.22.3**、Git 和 DSH Desktop。测试版本是 DSH `0.2.3-alpha.4`。先完全退出 DSH，包括托盘进程。下面的 PowerShell 命令新建独立配置，保留原来的对话、模型和插件不动。

```powershell
git clone --branch master https://github.com/bigdogaaa/dsh_desktop-kit.git
Set-Location dsh_desktop-kit
npm ci --ignore-scripts
$dshHome = Join-Path $env:USERPROFILE '.dsh-kit'
npm run desktop -- --home $dshHome
```

使用原生模型选择时，将路径换成实际程序路径并启动。使用 Qwen 时请先完成下一节的连接配置。

```powershell
.\start-dsh.cmd 'C:\path\to\DSH.exe' $dshHome
```

完整安装使用固定版本的 pnpm 准备 DSH 的 `profiles/desktop`，禁用依赖安装脚本。本地构建 Codex 插件，打包两个本地扩展到配置目录的 `kit-packages`。保留仓库、`node_modules` 和这些归档供启动和后续更新使用。若原配置里有来源不同的插件或关闭的同名插件，安装器会提示冲突，可改用独立目录。已有基础版安装可以在原 `--home` 上升级。

只想要权限、市场和三个优化插件时，可以直接用 `node install.mjs --home $dshHome`。这条轻量命令不会给新配置安装完整桌面菜单。可用 `--exports` 设置启动器传递的 `DSH_PPT_EXPORT_DIR`，默认在所选配置下的 `local-exports`。

## 连接 Qwen

用以下命令给新配置加上 [Qwen 模板](config/qwen.patch.yml)。也可以在首次安装命令末尾直接加 `--qwen`。如果已经自行配置模型，保留原配置即可。

```powershell
npm run desktop -- --home $dshHome --qwen
```

**希望恢复长会话传输加速时选 [SSH 连接步骤](transport/README.md)。** 目标机器需要能登录模型服务器的 SSH 别名和权限。启动器读取服务端模型目录及实际上下文上限，通过临时本机端口转发，支持增量传输、图像复用和结构化审核。命令窗口可退出，后台桥接跟随 DSH 进程结束。别名、SSH 私钥、服务地址、远端凭据路径和模型 ID 均由使用者提供。

**已有 OpenAI 兼容地址时可直连。** 在启动桌面的同一 PowerShell 7 窗口设置以下变量，每次新开终端都需重新提供。请替换示例值。直连不使用本仓库的 SSH 传输优化。

```powershell
$env:DSH_KIT_QWEN_BASE_URL = 'http://127.0.0.1:8000/v1'
$env:DSH_KIT_QWEN_MODEL = 'your-served-model-id'
$env:DSH_KIT_QWEN_CONTEXT = '1000000'
$env:DSH_KIT_QWEN_API_KEY = Read-Host '模型服务 API Key' -MaskInput
.\start-dsh.cmd 'C:\path\to\DSH.exe' $dshHome
```

上下文填服务真实值。模板允许每次请求最多 24 张图，单次生成上限 8192 token。服务也要支持对应的上下文、图片数和工具调用。达到 90 万上下文时沿用原部署的长等待时间和手动压缩策略。仓库不包含服务器部署、账号、会话、DSH 安装程序或原机器的源码自动构建环境。

## 安装后检查

使用 Qwen4 直连时，点击输入框的模型名称，在推理强度菜单选择 Off、Low、High 或 Xhigh。默认 High。模板通过 `chat_template_kwargs.reasoning_effort` 和 `enable_thinking` 同时传递档位和开关。接入其他模型前请核对服务端支持的档位。

日常任务选 **工作区自动（推荐）**。它使用 DSH 原生 `workspace-write`，保留沙箱。常规读取、搜索、编辑和工作区命令不额外调用审核模型。插件安装沿用现有审包流程。

跨项目时可以说“把同级项目 project-b 的 notes.md 里的草稿改成定稿”。非同级项目请给出完整文件路径或目标目录。[跨项目审核插件](plugins/dsh-cross-project/index.mjs) 只对本地原生 `write` 新建和 `read` 后的单处 `edit` 发起单次审核。当前会话使用 `inference-server` 时，审核模型核对本轮用户原话、目标和操作参数。只有明确的低风险决定才能自动放行。目录授权在文件工具取得沙箱策略后立即回收，不写入永久目录列表。

覆盖文件、敏感操作、目标不明确或审核失败时需要确认。超出支持范围的操作保留原生沙箱处理，可能直接拒绝。识别到直接删除、安装软件和部分安全设置变更时也会请求确认。

Windows 版的 [PowerShell 审批插件](plugins/dsh-shell-approval/index.mjs) 在原生 `pwsh` 申请越界时检查命令。普通命令照常执行。对支持的命令，DSH 用目标目录作为这一次进程的可写工作区，原会话权限不变。可以试着说“在同级项目 project-b 里用 PowerShell 新建 proof.txt，内容写 VERIFIED，再读取核对”。首次沙箱拒绝后可能看到一次带权限申请的重试。

当前支持前台单条、参数明确的 `Get-Content`、`Get-ChildItem`、`Get-Item`、`Get-Location`、`Get-FileHash`、`Test-Path`、`Resolve-Path` 和不覆盖已有目标的 `New-Item`（目录或 txt、md、csv、tsv、rst、tex 文件）。只接受简单路径和参数。命令链、脚本、后台任务、安装、删除、其他可执行程序等保持原生权限流程。Windows 原生 ACL 沙箱主要限制写入，不能隔离所有读取和网络访问。

未命中授权的候选命令交由当前 Qwen 审核，明确低风险才自动通过。需要人工判断时，在对话区选择“拒绝”“允许一次”“本次会话允许”或“始终允许”。高风险和授权范围不明时不提供记忆选项。成功执行后才记录授权，限相同来源项目、工作目录、目标目录和完整命令。会话授权仅在当前活动会话有效。永久授权保存在 `%USERPROFILE%\.dsh-shell-grants`，每条一个 JSON 文件，记录项目简称、命令名、时间和摘要。删除对应文件即可撤销，删除目录中的授权文件可全部撤销。不会保存命令正文或用户提问。

手动选择「自动审查」会启用本版 DSH 原生 Auto，退出工作区沙箱并逐次审核。要恢复工作区沙箱，在权限菜单选「工作区自动（推荐）」。此设置不能约束具备宿主权限的第三方插件内部行为，命令风险提示也不能识别所有脚本副作用。

| 位置 | 应具备的能力 |
| --- | --- |
| 输入框和协作面板 | 自动模式切换 1.0.2、Agent Teams 0.1.32 |
| 新建或打开 PPT 工程 | PPT 工作台 2.1.0。先加载 `ppt-maker` 技能，再使用制作、渲染、质检和导出工具 |
| 打开文档或流程图 | Office 1.2.2、内置 Office 预览和 Mermaid 0.5.3 |
| 插件页 → Codex 子智能体 | 搜索本机 Codex，选择模型、强度、权限。需要目标机器已安装并登录的 Codex。默认跟随本机模型目录，推理强度 medium，授权方式 approve-for-me |
| 浏览器工具 | Chrome DevTools MCP 1.15.0，无头启动，使用独立浏览器目录。需先安装 Chrome |
| 电脑操作 | 安装时传入 `--computer-use` 后，在支持电脑操作的模式中使用 Windows 原生工具。Windows 应用授权与 PowerShell 审批独立 |
| 会话 | 标准视图、详细用量、任务清单、子任务回传和大段结果预览 |

可用一个小任务验证。新建 CSV，加入 book、pen、book 三行，数量分别为 12、4、17。要求 DSH 只统计 book，用一页 PPT 报告总数，预览并检查后导出。应得到 29。更换机器后模型回复、性能、字体以及可见的 Codex 模型列表可能不同。

## 插件架构

插件各自打包，由 DSH 按 Profile 加载。仓库里的 Qwen 示例和 Windows 启动脚本属于部署配置，不需要编进插件。

| 插件 | 职责和接入点 |
| --- | --- |
| [本机 Codex](plugins/dsh-local-codex/README.md) | 通过 DSH 子智能体服务注册 `subagent_codex`，通过插件配置页和 Typert API 读取本机 Codex 的模型列表。 |
| [插件安装审批](plugins/dsh-reviewed-install/README.md) | 复用 DSH 插件市场、安装器、`plugin_vet` 和 `dsh-auto-review`，负责对话内的第三方插件安装。 |
| [工作区默认策略](plugins/dsh-workspace-defaults/index.mjs) | 在工作区沙箱内保留常规工具执行，对可识别的高风险命令请求确认。 |
| [跨项目文件审核](plugins/dsh-cross-project/index.mjs) | 对明确授权的文件操作申请一次临时目录权限。 |
| [PowerShell 审核](plugins/dsh-shell-approval/index.mjs) | 使用独立进程沙箱和精确命令授权。安装器使用仓库内的预构建模块，无需另装全局审核插件。 |
| [大段结果预览](plugins/dsh-context-preview/README.md) | 用原生会话存储保留长文本，给模型看首尾、缺失行号和完整文件路径。 |
| [循环提醒](plugins/dsh-loop-guide/README.md) | 主会话连续代码异常或交替查询没有进展时，给出一次提示。 |
| [长任务与分工](plugins/dsh-task-flow/README.md) | 协调原生清单和独立子会话，在代码工具内筛选数据，按工程提醒核对 PPT 交付条件。 |

三个优化插件使用独立开关。启动前设 `DSH_TASK_FLOW=0`、`DSH_CONTEXT_PREVIEW=0`、`DSH_LOOP_GUIDE=0` 可分别关闭。通过本仓库启动时默认启用工具内数据函数，需要让出 PTC 初始化器时设 `DSH_TASK_DATA=0`。先等任务结束，再完全退出桌面并重开。

## 使用原生桌面端和共享检索

保留原生 DSH Desktop、原有模型配置和本机插件。需要服务端搜索时，按 [共享检索接入说明](https://github.com/bigdogaaa/agent-infrastructure/blob/main/docs/dsh-native.md) 将 [SSH MCP 配置](https://github.com/bigdogaaa/agent-infrastructure/blob/main/clients/dsh-ssh.patch.yml) 合并到当前 DSH_HOME 的 `profiles/desktop/cordis.patch.yml`，替换 SSH 目标和服务端路径。请先备份原文件，避免覆盖已有设置。

完全退出桌面端后重新打开，用新会话核对 `mcp__research__web_search` 和 `mcp__research__open_page`。原生桌面继续处理本机文件、终端、Git 和 Office。无需安装远程桌面外壳或设备共享服务。回退时恢复补丁备份并重启。

## 权限行为与自测

套件升级时取消注册旧版 `dsh-workspace-approval`，保留原导出目录和文件。当前使用上表的独立审核模块。`export_file` 和 `export_pptx` 已下线。PPT 工作台仍可使用 `ppt_export`。

| 试什么 | 预期结果 |
| --- | --- |
| 让 DSH 读取当前工作区的一个文本文件 | 直接执行，工作区沙箱继续生效。 |
| 让 DSH 加载已经安装的技能，或搜索已配置的插件目录 | 使用 DSH 查看工具，按当前权限设置审批。 |
| 让 DSH **申请**安装一个第三方插件，然后在桌面审批卡里点「拒绝」 | 有风险或无法确认时出现审批卡。拒绝后不会安装。 |
| 要求 DSH 在另一个项目中用 PowerShell 新建指定的文本文件 | 符合条件的 `New-Item` 可在目标沙箱中自动执行。命令链及真正的完全访问仍由人工确认。 |

完整安装还提供 [对话内审包](plugins/dsh-reviewed-install/README.md)。原生市场搜索后，`install_reviewed_plugin` 对指定包执行静态审查和模型审核，仅明确允许的低风险安装可自动通过。此插件独立于工作区审批插件。

## 更新、回退与测试

在仓库目录运行下列命令，使用首次安装的同一配置目录。旧版 `reviewed-install` 用户也请先切换到 `master`。请先提交或保存本地工作。

```powershell
git fetch origin
git switch master
git pull --ff-only origin master
npm ci --ignore-scripts
$dshHome = Join-Path $env:USERPROFILE '.dsh-kit'
npm run desktop -- --home $dshHome
npm test
```

首次补装电脑操作时追加 `--computer-use`，需要补装 Qwen 时追加 `--qwen`。安装器保留本工具包管理的 Qwen 配置、已启用的电脑操作和导出目录。完成后按原连接方式重启。更换仓库位置或 Node 路径后重跑安装以刷新 Chrome 工具路径。

- 首次使用独立目录时，退出后改回原启动方式即可恢复原环境。升级已有目录前建议备份整个 `DSH_HOME`。安装器会为有变动的主配置和已有 Profile 清单生成 `.bak`。恢复插件依赖时也需要使用对应版本的清单及锁文件。
- `npm test` 检查安装器、连接参数和三个优化插件。SSH 桥测试见[传输说明](transport/README.md)。Codex 构建完成后运行 `node --test plugins/dsh-local-codex/test.mjs`。
- 若已有旧版工具包，仍要重新执行安装命令。只做 Git 拉取不会更新已安装到其他目录的插件。
