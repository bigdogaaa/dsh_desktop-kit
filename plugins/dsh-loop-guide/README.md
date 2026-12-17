# DSH 循环提醒

适用于 DSH 0.2.3-alpha.4。插件通过 `tools/result` 观察最终结果，通过 `agent/pre-step` 在主会话的下一步追加短提示。无需额外模型调用，保留 DSH 的 [连续重复提醒](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/guard/repeat-tool-reminder/README.md)。

* 连续两步仅有 `run_code` 代码异常时，提醒模型结合报错修正，预期异常或目标已达成时按用户要求结束。权限拒绝、超时、执行状态不明和观察到的写操作不参与计数。
* 连续四步按 A、B、A、B 交替执行本地 `read`、`grep` 或 `glob`，两项查询的参数和可见文本分别都没变时，提醒模型利用已有结果。并行批不拆成多步计数。

同一轮每种提醒最多一次，用户插话或压缩会打断连续计数。只在内存记录摘要与计数。插件不会重放命令、替模型审批、拦截工具或强制中止。提示本身随对话保存，是否采纳取决于主模型。

## 启用和关闭

该目录是独立 DSH bundle。也可将 `index.mjs` 复制到 DSH home，命名为 `dsh-loop-guide.mjs`，在 `cordis.patch.yml` 添加下列条目。启动器已经托管时无需额外安装。

```yaml
- insert:
    - id: dsh-loop-guide
      name: ./dsh-loop-guide.mjs
```

启动前设置 `DSH_LOOP_GUIDE=0` 可以关闭。手动安装时也可以移除对应配置项。运行 `node --test index.test.mjs` 可离线验证。
