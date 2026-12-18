# DSH Desktop Kit 维护交接

更新于 2026-12-18。套件分支为 `master`，本轮改动基于 `6909009`。验证环境为 Windows 11 x64、Node.js 24.22.3 和 [DeepSeek Harness 0.2.3-alpha.4](https://github.com/deepseek-ai/deepseek-harness/tree/da0d9842537f4ce472691d53ad9467eaa5a0b0a8)。

新机器请按 [README](README.md) 安装。2026-12-18 用干净源码目录和全新 Profile 构建，验证 Qwen 跨项目文件和 PowerShell 自动审核、后续未授权写入拦截，以及 Codex、Agent Teams、Office、Chrome 和 Windows 电脑操作工具注册。下方历史性能数据来自此前实验。

## 当前部署与本轮变更

DSH Desktop、Agent 运行时和设备操作都在 Windows 本机。Qwen4 FP8 推理与共享检索运行在服务端。检索通过独立的 [Search MCP](https://github.com/bigdogaaa/agent-infrastructure/blob/main/docs/dsh-native.md) 接入。克隆本仓库后仍需配置连接、凭据和桌面插件。安装与更新命令见 [README](README.md)。

| 范围 | 当前行为 | 维护入口 |
| --- | --- | --- |
| Qwen 主会话 | 新会话默认 High，可选 Off、Low、High、Xhigh。通过 `chat_template_kwargs` 传递 `enable_thinking`、`reasoning_effort` 和 `preserve_thinking`。服务端全局默认值未改动 | [Qwen 模板](config/qwen.patch.yml) |
| 会话权限 | 新会话默认 `workspace-write`。跨项目文件操作按次审核。手动选 Auto 后交给 DSH 原生审查 | [安装器](install.mjs) · [跨项目审核](plugins/dsh-cross-project/index.mjs) |
| 工作区审批 | 新会话选「工作区自动（推荐）」。保留原生沙箱，常规调用不增加审核请求。对可识别的直接高风险 Shell 操作补一次确认，保留 DSH 自带审批及独立安装审查。可选的 restoreAutoBefore 为毫秒时间戳，仅用于恢复指定日期前选过 Auto 的旧会话。 | [工作区默认策略](plugins/dsh-workspace-defaults/index.mjs) |
| 文件导出 | 旧工具 `export_file`、`export_pptx` 已下线。保留旧目录和文件，启动器继续传递 `DSH_PPT_EXPORT_DIR`。PPT 工作台有自己的 `ppt_export` | [启动器](start.mjs) |
| PowerShell | 受支持的前台越界命令由目标工作区沙箱执行。仅对相同项目、工作目录和完整命令复用用户授权。高风险操作不记忆 | [审核源码](plugins/dsh-shell-approval/index.mjs) |
| Windows 电脑操作 | `--computer-use` 在 13 个默认组件外启用 `@deepseek-ai/dsh-cua-bundle`，校验并解包官方 Windows x64 助手。应用授权仍在本机处理 | [组件清单](desktop.mjs) |

迁移时先退出桌面并备份实际使用的 `DSH_HOME`。检查主目录的 `cordis.patch.yml` 和 `profiles/desktop` 下的清单与补丁。重跑安装器会替换套件标记区块，取消旧插件注册。手动安装的独立包或标记外的额外注册需要分别检查。旧的脚本文件单独留在磁盘上不会自动加载。仅拉取代码不会改变现有安装。

回退时恢复与旧版本匹配的配置、插件脚本、清单、锁文件及本地插件包。仅恢复引用已删除脚本的 YAML 会导致启动失败。勿覆盖更新后的会话或导出文件。

## Windows 电脑操作排查

### 已观察到的耗时

取一次启用 Auto 的资源管理器会话中前 19 次已完成的 `cua_run_code` 调用，包含返回错误的调用。每次对应不同的步骤。以下时间来自本机事件时间戳，单位为秒。

| 范围 | 次数 | 合计 | 单次中位数 |
| --- | ---: | ---: | ---: |
| 步骤开始至发出工具调用 | 19 | 65.77 | 2.06 |
| 工具调用至返回结果 | 19 | 413.51 | 15.55 |
| 其中，读取能力 `getCapabilities` | 19 | 55.69 | 2.18 |
| 其中，获取应用 `getApp` | 18 | 71.74 | 2.18 |
| 其中，读取界面 `getState` | 18 | 138.62 | 2.71 |
| 其中，调用控件 `invoke` | 5 | 39.28 | 8.01 |

后四行包含在工具阶段内。最慢的 `getState` 为 38.25 秒，6 次读取的元素上限为 6000。该样本没有独立记录推理、权限确认、排队和 Windows API 时间。不能把工具总时长当成底层 UIA 延迟，也不能据此断定 Auto 是主因。

复算时按步骤关联 `step/start` 与 `tool/call`，按调用 ID 关联 `tool/result`。内部操作按 `rootCallId` 归组，用 `subCallId` 配对 `tool/ptc-dispatch-start` 与 `tool/ptc-dispatch`。只记录时间、方法和错误类型，避免提交原始会话、截图、窗口内容和凭据。

### 建议的验证顺序

1. **分段计时。** 在隔离配置、固定测试目录和相同窗口状态下重复只读任务。分别记录主模型、Auto 评审、用户授权等待和本机执行时间，比较成功率、中位数、P95、模型请求数和抢焦点次数。[原生 Auto](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842/packages/experimental/auto-review/src/index.ts) 会审查内部调用，[派发开始事件](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842/packages/core/tool-registry-ptc/src/ptc.ts) 早于执行准备。保持权限边界，避免通过完全访问模式做性能对照。
2. **先减少往返。** 文件查询优先走文件工具或 PowerShell，资源管理器窗口可评估 [Shell COM](https://learn.microsoft.com/en-us/windows/win32/shell/shell-windows)。必须看界面时，利用 [CUA 的持久执行环境](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842/packages/experimental/cua/README.zh.md) 复用已授权且仍有效的应用与窗口对象。`getApp` 内部会查询能力。限制树的深度和节点数，界面变化后重新观察，勿复用过期控件 ID。
3. **单独评估焦点。** 样本中 `paste` 返回过 `FOREGROUND_REQUIRED`，随后发生了显式激活。控件支持时优先 `invoke`、`setValue`。部分键鼠操作可走窗口消息。剪贴板粘贴、系统输入或特定应用可能要求前台，失败后先核实状态再决定是否切换。[Windows 提供方限制](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842/packages/experimental/cua-windows/README.zh.md)
4. **再评估开源替代。** 在相同任务上对比 [FlaUI-MCP](https://github.com/shanselman/FlaUI-MCP) 的批量操作与 [WinProbe](https://github.com/wosoolsoft/WinProbe) 的后台控件操作，参考 [Microsoft UFO²](https://github.com/microsoft/UFO/blob/main/documents/docs/ufo2/core_features/hybrid_actions.md) 的 API 优先策略。以上仅完成调研，未安装、未测得加速倍数。

## Codex 子智能体后续工作

继续使用 [dsh-local-codex](plugins/dsh-local-codex/README.md)。与 [官方提供方](https://github.com/deepseek-ai/deepseek-harness/tree/da0d9842/packages/subagent/subagent-codex) 都注册 `codex` 和 `subagent_codex`，同一配置只启用一个。两者都委派一次性文本任务。定制版增加本机程序发现、模型目录、推理档位和桌面设置。主会话的 High 与子智能体的 `medium`、`approve-for-me` 分开配置。

本机桌面优先发现 Codex CLI `0.178.0-alpha.5`，终端另有 `0.161.0`，配套官方插件固定 `0.153.4`。升级前先核对实际命中的程序版本。后续优先将协议、模型目录分页、取消、并发隔离和进程清理测试纳入仓库，再评估减少与上游重复的代码。本轮未修改此插件。

## 验证记录

| 检查 | 结果与边界 |
| --- | --- |
| 根目录 `npm test` | 38 项通过，覆盖安装、迁移、连接和三个优化插件 |
| 扩展测试 | 63 项通过，已包含上述 38 项。另运行 `transport/*.test.mjs`、`plugins/dsh-local-codex/test.mjs`、`plugins/dsh-reviewed-install/test/approval.test.mjs`。需先构建本机 Codex 插件。审包测试通过本地 Node 加载钩子解析已构建 DSH Host 的依赖，钩子未入库 |
| 桌面 Host 隔离验证 | 实际打包的 Host 加模拟模型后端，五轮按 High 默认、Low、Xhigh、Off、High 验证请求。触发一次原生 Auto 审查，当前会话保持 Auto，新会话回到工作区写入，旧导出工具不再出现在请求中 |
| Codex 兼容性抽测 | 上游单元测试 57 项通过。定制版复用其中 22 项协议测试并补测 3 项。上述三个 CLI 版本均通过各自的一次隔离委派，使用本地模拟 Responses 服务。比较脚本未入库，没有测真实模型质量 |

在新环境中先按 README 使用独立目录验证安装。检查模型菜单和首轮请求、Auto 跨轮保持、新会话权限、旧插件注册与导出目录，再单独核对共享检索和电脑操作。不要把本机可选插件或隔离测试环境当作全新安装的默认状态。
