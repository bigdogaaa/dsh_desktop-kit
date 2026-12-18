// Native DSH workspace-write supplies isolation and authorization. This plugin
// never grants an approval and never changes an explicit new selection.
export const inject = ['permissionPresets', 'systemPrompt']

// Reuse the existing desktop boundary warning for direct destructive commands.
// It adds a confirmation, never a grant. It is not a shell parser.
const riskyCommand = /\b(?:Remove-Item|Clear-Disk|Format-Volume|Remove-Partition|Invoke-Expression|sudo|chmod|icacls)\b|(?:^|[;|&\r\n])\s*(?:rm|rmdir|del|erase|rd)\s|\bgit\s+(?:clean\b|reset\s+--hard\b|push\b[^;\r\n]*\s--force\b)|\b(?:npm|pnpm|yarn|bun|pip3?|uv|winget|choco)(?:\.cmd|\.exe)?\s+(?:install|add|dlx|exec)\b|\bnpx\b|\bdsh\s+plugin\b[^;\r\n]*\b(?:add|install|update|remove)\b/i;

export function apply(ctx, config = {}) {
  const presets = ctx.permissionPresets
  const cutoff = config.restoreAutoBefore
  if (Number.isSafeInteger(cutoff) && cutoff > 0) {
    ctx.on('agent/created', ({agent}) => {
      const session = agent.session
      if (presets.current(session) !== 'auto') return
      const selection = session.snapshotEvents().findLast(e => e.type === 'permission/preset')
      if (selection?.data.preset !== 'auto' || !(selection.time < cutoff)) return
      const target = presets.resolve('workspace-write')
      if (target.sandbox === 'workspace-write' && target.approval === 'ask') {
        presets.set(session, 'workspace-write')
      }
    })
  }
  ctx.systemPrompt.section({
    name: 'workspace-defaults:autonomy',
    order: ctx.systemPrompt.getSectionOrder('TOOL_PWSH') + 0.1,
    text: [
      'Follow the user’s scope and the current permissions. Carry out ordinary authorized workspace tasks without asking for redundant confirmation.',
      'Use the native sandbox and workspace-relative paths. Keep intermediate and final files in the workspace unless the user specified a different destination.',
      'Use native approvals for necessary boundary crossings. Do not also ask in chat. Request only the access the specific action requires.',
      'Pause for uncertain authorization, destructive or external side effects. Never work around a denial. For plugin installation use the reviewed installer when available.'
    ].join(' '),
    retirement: 'Workspace autonomy guidance is no longer active.'
  })
  ctx.on('tools/pre-execute', async (exec, next) => {
    const gate = await next()
    if (gate.kind !== 'allow' || !exec.agent || !['pwsh','bash'].includes(exec.name) ||
        presets.current(exec.agent.session) !== 'workspace-write') return gate
    const args = exec.arguments
    // An explicit escalation already requires a one-time approval from DSH.
    if (args.sandbox_permissions === 'danger-full-access' ||
        typeof args.command !== 'string' || !riskyCommand.test(args.command)) return gate
    return {kind:'ask', reason:'该命令涉及删除、安装软件或修改安全设置，请确认本次操作。'}
  }, {prepend:true})
}
