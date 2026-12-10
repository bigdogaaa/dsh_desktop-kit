import { build } from 'esbuild';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = import.meta.dirname;
const dist = join(root, 'dist');
await mkdir(dist, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: { index: 'src/index.ts', typert: 'src/typert.js' },
  outdir: dist,
  bundle: true,
  packages: 'external',
  platform: 'node',
  format: 'esm',
  target: 'node24',
});

const client = await build({
  absWorkingDir: root,
  entryPoints: ['src/client/index.ts'],
  outfile: join(dist, 'client.js'),
  bundle: true,
  write: false,
  format: 'cjs',
  target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'zod', '@deepseek-ai/dsh-client-ui-primitives/client'],
});
const script = client.outputFiles.find(file => file.path.endsWith('.js')).text;
const stylesheet = client.outputFiles.find(file => file.path.endsWith('.css')).text;
// Cordis Client modules register their factory and styles with the DSH loader.
await writeFile(join(dist, 'client.js'), `window.__ModuleLoader__.load({
  id: 'dsh-local-codex',
  factory(require) {
    const module = { exports: {} };
    ${script}
    return module.exports;
  },
  meta: () => ({ stylesheets: { 'codex-settings.css': { text: () => ${JSON.stringify(stylesheet)} } } }),
});\n`);
await Promise.all(['cordis.patch.yml', 'icon.svg', 'locale'].map(file =>
  cp(join(root, 'src', file), join(dist, file), { recursive: true })));
