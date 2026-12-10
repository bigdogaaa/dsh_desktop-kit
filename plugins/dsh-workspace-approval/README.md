# DSH 工作区审批

这个插件为 DSH 提供带范围校验的文件导出和工作区权限审核。首次加载会创建默认导出目录 `DSH_HOME/local-exports`。它可与对话内插件安装审批分别启用。

支持 DSH `0.2.3-alpha.4`。在本目录打包后用 DSH 原生插件管理器安装。

```powershell
npm pack --ignore-scripts
dsh plugin --profile <配置名> add (Resolve-Path ./dsh-workspace-approval-0.1.0.tgz)
```

如果这个配置已经通过根目录的 `install.mjs` 安装过相同的权限模块，继续使用原安装方式，或先按根目录 README 清除它生成的配置区块，再装此包。两种安装方式指向同一份实现。

如需自定义导出目录，在 Profile 的 `cordis.patch.yml` 覆盖配置。目录需要预先创建。

```yaml
- id: dsh-kit-boundary
  config:
    output: 'C:/DSH Exports'
```
