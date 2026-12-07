import { startBridge } from './bridge.mjs';

export const BRIDGE_TOKEN_ENV = 'CODEX_AGENT_BRIDGE_TOKEN';

export async function connectModel() {
  const host = process.env.CODEX_AGENT_SSH_HOST;
  const port = Number(process.env.CODEX_AGENT_MODEL_PORT || 8000);
  const keyPath = process.env.CODEX_AGENT_SERVER_KEY_FILE;
  const modelId = process.env.CODEX_AGENT_MODEL;
  if (!host || !keyPath || !modelId) {
    throw Error('Set CODEX_AGENT_SSH_HOST, CODEX_AGENT_MODEL, and CODEX_AGENT_SERVER_KEY_FILE before starting.');
  }
  const bridge = await startBridge({ host, port, keyPath });
  try {
    const reply = await fetch(bridge.baseUrl + '/models', {
      headers: { Authorization: 'Bearer ' + bridge.token },
      signal: AbortSignal.timeout(20000),
    });
    if (!reply.ok) {
      const body = await reply.json().catch(() => null);
      throw Error(`vLLM /models returned HTTP ${reply.status}: ${body?.error?.message ?? reply.statusText}`);
    }
    const { data } = await reply.json();
    const model = data?.find(item => item.id === modelId);
    if (!model) throw Error(`Model ${modelId} is not installed at this endpoint`);
    return { bridge, model, host, port };
  } catch (error) {
    bridge.close();
    throw error;
  }
}
