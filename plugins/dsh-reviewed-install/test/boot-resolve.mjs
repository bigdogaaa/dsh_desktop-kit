import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const parentURL = pathToFileURL(join(process.env.DSH_REVIEWED_TEST_BOOT, 'module-resolution.mjs')).href;
const integration = pathToFileURL(join(import.meta.dirname, '..', 'node_modules') + '/').href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@deepseek-ai/') && context.parentURL?.startsWith(integration)) {
      return next(specifier, { ...context, parentURL });
    }
    return next(specifier, context);
  },
});

// The offline test registry serves only one locally generated fixture.
if (process.env.DSH_REVIEWED_TEST_FIXTURE) {
  const bytes = await readFile(process.env.DSH_REVIEWED_TEST_FIXTURE);
  const name = 'dsh-reviewed-install-fixture';
  const version = '1.0.0';
  const root = 'https://registry.npmjs.org/';
  const tarball = `${root}${name}/-/${name}-${version}.tgz`;
  const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
  const original = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    if (String(url) === `${root}${name}/${version}`) return Promise.resolve(Response.json({ name, version, dist: { tarball, integrity } }));
    if (String(url) === tarball) return Promise.resolve(new Response(bytes));
    return original(url, options);
  };
}
