import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const manifest = require.resolve('chrome-devtools-mcp/package.json');
const entry = resolve(dirname(manifest), require(manifest).bin['chrome-devtools-mcp']);

export function chromeArgs(home) {
  const args = [entry, '--headless', '--userDataDir', join(home, 'chrome-devtools-profile'),
    '--no-usage-statistics', '--no-performance-crux'];
  if (process.platform === 'win32') {
    const local = process.env.USERPROFILE && join(process.env.USERPROFILE, 'AppData', 'Local');
    const binary = [process.env.LOCALAPPDATA, local].filter(Boolean)
      .flatMap(root => ['Bin', 'Application'].map(directory =>
        join(root, 'Google', 'Chrome', directory, 'chrome.exe')))
      .find(existsSync);
    if (binary) args.push('--executablePath', binary);
  }
  return args;
}
