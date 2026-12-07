import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { installCodex } from '../codex-agent/native.mjs';

const version = '0.1.14';
const desktopFile = 'T3 Code (Beta).exe';
const release = `https://github.com/pingdotgg/t3code/releases/download/v${version}`;

function appDir(state) {
  return join(state, `desktop-${version}-x64`);
}

export function desktopBinary(state) {
  return join(appDir(state), desktopFile);
}

async function download(url, file, expected) {
  const [status] = await once(spawn('curl.exe', [
    '--fail', '--location', '--retry', '2', '--max-time', '240', '--silent', '--show-error',
    '--output', file, url,
  ], { windowsHide: true, stdio: 'inherit' }), 'exit');
  if (status !== 0) throw Error('Download failed: ' + url);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw Error('SHA-256 mismatch: ' + url);
}

export async function installDesktop(state, codexRoot) {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw Error('This launcher is packaged for Windows x64.');
  }
  await installCodex(codexRoot);
  if (await access(desktopBinary(state)).then(() => true, () => false)) {
    console.log(`T3 Code ${version} is already installed.`);
    return;
  }
  await mkdir(state, { recursive: true });
  const staging = await mkdtemp(join(await realpath(state), 'install-'));
  const archive = join(staging, '7zip-bin.tgz');
  const installer = join(staging, `T3-Code-${version}-x64.exe`);
  const payload = join(staging, 'desktop');
  console.log(`Downloading official T3 Code ${version} for Windows x64...`);
  try {
    await download(`${release}/T3-Code-${version}-x64.exe`, installer,
      '8c1f0d19635dad6d309a54bc22bb7b6fe2fd824c959cefdc03c4ffecbe6dcb53');
    await download('https://registry.npmjs.org/7zip-bin/-/7zip-bin-5.2.0.tgz', archive,
      '04f9738ee00be8be53f5d06254a9e6e4b5117b17f8b74058477d870e62764a7d');
    const extractor = 'package/win/x64/7za.exe';
    const [tarStatus] = await once(spawn('tar.exe', [
      '-xf', archive, '-C', staging, extractor,
    ], { windowsHide: true, stdio: 'inherit' }), 'exit');
    if (tarStatus !== 0) throw Error('Could not unpack the installer extractor');
    const [status] = await once(spawn(join(staging, extractor), [
      'x', '-y', '-bso0', '-bsp0', '-bse0', '-o' + payload, installer,
    ], { windowsHide: true, stdio: 'inherit' }), 'exit');
    // The installer is an embedded 7z with an executable trailer.
    if (status !== 0 && status !== 1) throw Error('Could not unpack T3 Code Desktop');
    await Promise.all([
      access(join(payload, desktopFile)),
      access(join(payload, 'resources', 'app.asar')),
      access(join(payload, 'resources', 'server.asar')),
    ]);
    try {
      await rename(payload, appDir(state));
    } catch (error) {
      if (!(await access(desktopBinary(state)).then(() => true, () => false))) throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  console.log(`Installed T3 Code ${version}.`);
}
