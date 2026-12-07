# DSH Desktop Kit

给 Windows 上的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 桌面端加一层权限配置。默认使用工作区沙箱。已安装技能的加载和插件目录查询沿用 DSH 的正常工具流程。符合当前用户请求的文件可以经模型审核，复制到指定的本机目录。安装第三方插件和全权限命令走 DSH 桌面的审批卡。

## 安装

准备 Node.js 24 和现有的 DSH 桌面端。权限模块在 DSH 0.2.3-alpha.4 上做过集成验证。新版本需要确认插件管理和审批接口兼容。建议首次用独立目录测试，旧版 DSH 需要完全退出后再启动。

```powershell
node .\install.mjs --home "$env:USERPROFILE\.dsh-kit" --exports "$env:USERPROFILE\Documents\DSH Exports"
.\start-dsh.cmd "C:\path\to\DSH.exe" "$env:USERPROFILE\.dsh-kit"
```

默认配置目录为 `DSH_HOME`，未设置时为 `~/.dsh`。安装器保留已有配置，用标记区块管理自己的配置。已有配置发生修改时，会留下同目录备份。若已有旧版权限模块，请先在独立的 `DSH_HOME` 使用本仓库。要撤销，可恢复备份，或者移除 `cordis.patch.yml` 内的 `dsh-desktop-kit` 区块后重启。

## 可选的 Qwen 接入

把 [Qwen 配置示例](config/qwen.patch.yml) 的内容合并到所选 `DSH_HOME` 的 `cordis.patch.yml`，保留原有配置并避免重复的插件 ID。启动前在本机环境中设置 `DSH_KIT_QWEN_BASE_URL`、`DSH_KIT_QWEN_API_KEY`、`DSH_KIT_QWEN_MODEL` 和 `DSH_KIT_QWEN_CONTEXT`。URL 应指向自己的 OpenAI 兼容 API（例如 `http://127.0.0.1:8000/v1`）。模型名和上下文长度以服务端实际支持为准。24 张图也需要服务端与模型支持。

自动审核目前接入 `inference-server` 模型，使用严格的 JSON 决策格式。模型超时、返回格式不匹配或无法判断时，DSH 会继续走正常审批。自动导出限于设置好的本机目录，不会覆盖已有文件。原部署的模型服务、SSH 隧道和自动构建更新器需要在各机器上独立配置。

## 验证

```powershell
node --test
```
