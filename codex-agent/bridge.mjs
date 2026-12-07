import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const routes = new Set(['GET /v1/models', 'POST /v1/responses']);
const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";

export async function startBridge({ host, port, keyPath }) {
  if (!/^[\w][\w.@-]*$/.test(host)) throw Error('Invalid SSH host or alias');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid vLLM port');
  if (!keyPath.startsWith('/')) throw Error('The server key file must be an absolute Linux path');
  const source = await readFile(new URL('./model_request.py', import.meta.url));
  const program = `import base64;exec(base64.b64decode('${source.toString('base64')}'))`;
  const token = randomBytes(32).toString('hex');
  const authorization = Buffer.from('Bearer ' + token);
  const children = new Set();

  const server = createServer((req, res) => {
    const supplied = Buffer.from(req.headers.authorization ?? '');
    if (supplied.length !== authorization.length || !timingSafeEqual(supplied, authorization)) {
      res.writeHead(401).end();
      return;
    }
    if (!routes.has(req.method + ' ' + req.url)) {
      res.writeHead(404).end();
      return;
    }
    const remote = ['exec python3 -u -c', program, req.method, req.url, String(port), keyPath];
    const child = spawn('ssh', [
      '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8',
      '-o', 'ServerAliveInterval=20', '-o', 'ServerAliveCountMax=3',
      host, remote[0] + ' ' + remote.slice(1).map(quote).join(' '),
    ], { windowsHide: true });
    children.add(child);
    let header = Buffer.alloc(0);
    let diagnostic = '';

    function fail(message) {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) res.destroy();
      else res.writeHead(502, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { message } }));
    }

    child.on('error', error => fail(error.message));
    child.stderr.setEncoding('utf8').on('data', chunk => {
      diagnostic = (diagnostic + chunk).slice(-1600);
    });
    child.stdout.on('data', chunk => {
      if (!res.headersSent) {
        header = Buffer.concat([header, chunk]);
        const newline = header.indexOf(10);
        if (newline === -1 && header.length < 4096) return;
        try {
          const [status, type] = JSON.parse(header.subarray(0, newline).toString());
          res.writeHead(status, { 'content-type': type });
          res.flushHeaders();
        } catch {
          child.kill();
          fail('Invalid response header from SSH model bridge');
          return;
        }
        chunk = header.subarray(newline + 1);
        header = Buffer.alloc(0);
      }
      if (chunk.length && !res.write(chunk)) child.stdout.pause();
    });
    res.on('drain', () => child.stdout.resume());
    res.on('close', () => {
      if (!res.writableFinished) child.kill();
    });
    child.on('close', code => {
      children.delete(child);
      if (code === 0 && res.headersSent) res.end();
      else fail(diagnostic.trim() || 'SSH model connection closed');
    });
    child.stdin.on('error', () => {});
    req.on('error', () => child.kill());
    req.pipe(child.stdin);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    token,
    close() {
      server.close();
      server.closeAllConnections();
      for (const child of children) child.kill();
    },
  };
}
