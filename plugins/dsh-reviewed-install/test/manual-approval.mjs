import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export function apply(ctx, { control }) {
  ctx.on('approval/request', async (request, next) => {
    if (request.toolName !== 'install_reviewed_plugin') return next();
    const id = randomUUID();
    const pending = { id, tool: request.toolName, reason: request.reason };
    await writeFile(join(control, 'pending.json'), JSON.stringify(pending, null, 2));
    console.log('REVIEWED_INSTALL_MANUAL_PENDING ' + JSON.stringify(pending));
    for (const end = Date.now() + 14 * 60_000; Date.now() < end && !request.signal?.aborted;) {
      const decision = await readFile(join(control, 'decision.json'), 'utf8').then(JSON.parse, error => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if (decision?.id === id) return decision.approve === true ? 'allowed-once' : 'rejected';
      await wait(600, undefined, { signal: request.signal }).catch(error => {
        if (!request.signal?.aborted) throw error;
      });
    }
    return request.signal?.aborted ? 'cancelled' : 'unavailable';
  });
}
