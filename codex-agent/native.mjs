import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

const version = '0.174.0';
const windowsTarget = { x64: 'x86_64-pc-windows-msvc', arm64: 'aarch64-pc-windows-msvc' };

function packageBinary(directory, target) {
  return join(directory, 'package', 'vendor', target, 'bin', 'codex.exe');
}

export async function getCodexBinary(root) {
  if (process.env.CODEX_AGENT_BIN) return process.env.CODEX_AGENT_BIN;
  if (process.platform !== 'win32') return 'codex';
  const target = windowsTarget[process.arch];
  if (target) {
    const binary = packageBinary(join(root, '.state', `codex-cli-${version}-${process.arch}`), target);
    if (await access(binary).then(() => true, () => false)) return binary;
  }
  throw Error('Independent Codex CLI missing. Run: node launch.mjs install');
}

export async function installCodex(root) {
  const arch = process.arch;
  const target = windowsTarget[arch];
  if (process.platform !== 'win32' || !target) {
    throw Error('The bundled installer supports Windows x64 and ARM64. Set CODEX_AGENT_BIN to an installed CLI on other platforms.');
  }
  const state = join(root, '.state');
  const install = join(state, `codex-cli-${version}-${arch}`);
  const binary = packageBinary(install, target);
  if (await access(binary).then(() => true, () => false)) {
    console.log(`Codex CLI ${version} is already installed.`);
    return;
  }
  console.log(`Downloading Codex CLI ${version} for Windows ${arch}...`);
  const metadata = await fetch(`https://registry.npmjs.org/@openai%2fcodex/${version}-win32-${arch}`, {
    signal: AbortSignal.timeout(20000),
  });
  if (!metadata.ok) throw Error(`npm metadata HTTP ${metadata.status}`);
  const { dist } = await metadata.json();
  await mkdir(state, { recursive: true });
  const staging = await mkdtemp(join(await realpath(state), 'install-'));
  const archive = join(staging, 'codex.tgz');
  try {
    const [download] = await once(spawn('curl.exe', [
      '--fail', '--location', '--max-time', '180', '--silent', '--show-error',
      '--output', archive, dist.tarball,
    ], { stdio: 'inherit', windowsHide: true }), 'exit');
    if (download !== 0) throw Error('Could not download Codex package');
    const hash = createHash('sha512');
    for await (const chunk of createReadStream(archive)) hash.update(chunk);
    if ('sha512-' + hash.digest('base64') !== dist.integrity) throw Error('Codex package integrity mismatch');
    const [code] = await once(spawn('tar.exe', ['-xzf', archive, '-C', staging], {
      stdio: 'inherit', windowsHide: true,
    }), 'exit');
    if (code !== 0) throw Error('Could not extract Codex package');
    await access(packageBinary(staging, target));
    await mkdir(install, { recursive: true });
    try {
      await rename(join(staging, 'package'), join(install, 'package'));
    } catch (error) {
      if (!(await access(binary).then(() => true, () => false))) throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  console.log(`Installed Codex CLI ${version}.`);
}
