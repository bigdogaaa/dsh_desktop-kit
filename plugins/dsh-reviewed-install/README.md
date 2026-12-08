# DSH Reviewed Install

在 DeepSeek Harness 对话中审查并安装社区插件。使用原生 `plugin_market` 搜索，使用 `install_reviewed_plugin` 审查并发起安装。支持 DSH 0.2.3-alpha.4 起的 0.2 系列。

## 安装到测试配置

在装有 Node.js 24 和 DSH 的环境中，从本目录打包，再通过 DSH 安装到专用配置。

```powershell
npm pack --ignore-scripts
dsh plugin --profile <测试配置> add <生成的 tgz 绝对路径>
```

启动配置后保持 `workspace-write`。对 DSH 说「找一个能制作、质检并导出可编辑 PPTX 的插件，审查通过后安装并用它做一页演示」。安装到 DSH Host 的插件在工作区沙箱之外执行，插件只发放当前安装调用的一次性审批。

默认缓存位于 `DSH_HOME/reviewed-install/archives`。没有设置 `DSH_HOME` 时使用用户目录下的 `.dsh`。可以在 `reviewed-plugin-install` 的 Cordis 配置中指定 `packageCache`，需写入一个绝对路径且位于对话工作区之外。原生包管理器将暂存的归档作为安装来源，保留已安装插件依赖的归档以供后续重建。审核默认沿用当前对话的模型，可以通过 `reviewerModel` 和 `reviewerModelProvider` 指定审核模型。

## 审批规则

1. 固定 npm 官方仓库的包名和精确版本。验证归档 SHA-512，按归档原样解包给 `dsh-security-pack` 的 `plugin_vet` 审查，正式安装使用同一份归档。
2. 完整通过静态审查且没有运行时依赖或安装脚本时，调用 `dsh-auto-review` 的无工具模型审查器，确认和用户请求相符。只有明确返回允许、风险符合策略才自动审批。
3. 部分文件没有扫到、包存在运行时依赖或安装脚本、审查有警告或模型无法确定时，走当前配置的人工审批链。授权仅针对当前安装，本插件不会给生命周期脚本添加持久授权。

第三方审核器只在本插件发起的这一项安装审批中运行。日常文件、命令、网络及原生插件管理命令继续走所在配置的既有权限规则。只启用这条接入时，审批卡仍提供 DSH 原生的一次性授权。

## Windows 隔离验证

`test/ppt-trial.mjs` 使用本工作区已构建的 DSH Desktop Host 和 Qwen，在 `runtime/dsh-alpha4/reviewed-install-test-*` 新建配置、会话和工作区。日志保存在该目录的 `control`。测试中的人工审批回答器模拟桌面审批入口，测试记录可区分真实模型自动裁决与人工答复。传入 `--verify-auto` 时，会改用无运行时依赖的本地测试包验证自动审批和原生安装。

```powershell
$node = 'runtime/dsh-alpha4/node-v24.22.3-win-x64/node.exe'
& $node dsh-desktop-kit/plugins/dsh-reviewed-install/test/ppt-trial.mjs
& $node dsh-desktop-kit/plugins/dsh-reviewed-install/test/ppt-trial.mjs --verify-auto
```

源码模式需要先在本目录用 `npm ci --ignore-scripts --legacy-peer-deps` 安装依赖。打包验证模式 `--verify-bundle` 从 `runtime/dsh-alpha4/dsh-reviewed-install-0.1.0.tgz` 加载成品。
