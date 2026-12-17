# DSH 长任务与分工

在本机 Qwen 桌面启动器中已启用。正常提出任务即可。比如“根据工作区的统计表制作汇报，让一位子智能体核对数字，检查每页再导出”。如果希望由主会话完成，可直接说“不要委派”。

## 工作方式

- **规划**。用任务描述中的动作和交付物识别长任务。建议模型用 [DSH 清单](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/todo.md)安排依赖和验收。连续查阅材料达到八次且尚未建页时，提醒检查进度。按轮次清理临时状态，目标、清单和历史仍由 DSH 管理。问答可能误判，清单和委派都由模型决定。
- **分工**。沿用 [DSH 独立子会话](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/README.md)。鼓励只传任务范围、文件位置、口径和回传要求，在子会话首步提醒简短汇报。主会话收到完成事件后核验依据。插件不复制父历史，不改变已有的 [fork](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-fork-in-process/README.md)。上下文隔离不限制共享文件访问，权限仍由 DSH 执行。已有规划模式或启用的 Agent Teams 接管时让位。
- **筛选**。可在 [PTC 代码工具](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/ptc-runtime/ptc-runtime/README.md)中使用下方函数。在第一次获准读取后，先筛选和聚合，再传给模型或下游工具。首次读取仍需访问完整数据。插件不会改写参数或强制删减，模型也可以直接用原生工具。
- **PPT**。使用已安装的 ppt-maker 时提醒先选主题再建工程。质检返回阻断项时，补充最多六个页号、问题类型和元素标识。切换目录或成功编辑时重置证据，局部渲染与局部检查不算全页。交付提示仅供复核，实际导出仍由 ppt-maker 校验。直接改磁盘文件不一定能被此插件观察到。

这些选择参考了 [Deep Agents 的规划与分工](https://docs.langchain.com/oss/javascript/deepagents/overview)、[Anthropic 对委派边界的实践](https://www.anthropic.com/research/multi-agent-research-system)与[在工具侧处理数据的做法](https://www.anthropic.com/engineering/code-execution-with-mcp)。保留现有工具、模型和审批，无额外模型请求或后台调度服务。

## 数据示例

以下片段在 DSH 的 TypeScript 模式下运行。CSV 使用逗号分隔，字段值按字符串精确匹配。同字段多个值取并集，跨字段取交集。

```js
const input = await tools.read({ file_path: 'deliveries.csv' })
const t = dshData.csv(input, {
  where: { status: 'delivered', month: ['4', '5'] },
  columns: ['month', 'station', 'minutes', 'target']
})
inspect({ total: t.total, matched: t.matched, late: t.rows.filter(
  row => Number(row.minutes) > Number(row.target)
).length })
```

部分读取、截断、错列和重复表头会报错。先取齐连续行再算总数。对长资料可用 `dshData.find(input, ['关键词'], 1, 20)` 在已读取窗口里查找字面量，保留上下各一行，优先保留命中行。检查 `partial` 和 `truncated` 后再判断是否需要补读。

## 安装与回退

适配 DSH `0.2.3-alpha.4`。本机启动器按启动时的源文件同步。其他机器可按 DSH bundle 安装此目录，也可将 `index.mjs` 复制到 DSH home 并命名为 `dsh-task-flow.mjs`，在该目录的 `cordis.patch.yml` 中加入下列配置。每台机器只选一种方式。

```yaml
- insert:
    - id: dsh-task-flow
      name: ./dsh-task-flow.mjs
```

启动前设置 `DSH_TASK_FLOW=0` 关闭整个插件。仅关闭数据函数可设 `DSH_TASK_DATA=0`。本机 Qwen 启动器默认开启数据函数，单独安装时需显式设 `DSH_TASK_DATA=1`。PTC 只有一个初始化器插槽，已占用或不兼容时退回普通工具。卸载初始化器会清理宿主运行中的 PTC 环境，请在任务结束、完全退出后更改配置并重启。

在本目录运行 `node --test index.test.mjs data.test.mjs` 可离线验证。插件不打包模型、PPT 工具或会话数据。
