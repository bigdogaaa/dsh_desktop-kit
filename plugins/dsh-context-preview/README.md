# DSH 大段结果预览

适用于 DSH 0.2.3-alpha.4。调用原生 [spillStore](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/spill/spill-local/README.md)，无需模型、网络或独立数据库。插件只处理新增工具结果，不改变已有对话。

主会话的本地 `grep` 和 `glob` 需要同时提供 `read`。本地 `run_code` 需要实际调用过 `read`，且观察到的所有子工具都属于成功的 `read`、`grep`、`glob`。DSH 子会话仅适用后一种情况。这里只判断工具输出能否预览，不能根据子工具判断代码本身是否有副作用。

首个文本块达到 8 KiB 后，插件尝试保存完整文本。确认写入长度后，显示约 6 KiB 的完整首尾行、缺失行号和存储位置。附加状态块照常显示。行号对应保存的输出文件，原文件的行号可能不同。工具返回给程序的值保持完整。回读可以使用 `read(file_path, offset, limit)` 或 `grep`。若需要全面核对所有行，应分段读全或在程序内做全量计算。

直接 `read`、技能、图像、权限提示、失败、已有保存路径、超长单行、超过 256 KiB 的原始块以及其他插件已替换的结果不进入本策略。原生限制继续生效。存储不可用时沿用原结果。原生本地存储默认在临时目录保存，启动时可清理超过 30 天的文件。需要长期引用的证据请留在项目中。

## 启用和关闭

该目录是独立 DSH bundle。也可将 `index.mjs` 复制到 DSH home，命名为 `dsh-context-preview.mjs`，在 `cordis.patch.yml` 中加入以下条目。已经由启动器托管时不要重复添加。

```yaml
- insert:
    - id: dsh-context-preview
      name: ./dsh-context-preview.mjs
      config:
        previewBytes: 6144
```

支持 4096 到 65536 的整数，开始保存的阈值为该值加 2048 字节。启动前设置 `DSH_CONTEXT_PREVIEW=0` 可以关闭。手动安装时也可以移除对应配置项。运行 `node --test index.test.mjs` 可离线验证。
