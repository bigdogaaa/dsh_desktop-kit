import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { createLongSessions, sampleLog } from './long-session.mjs';
import { deflateSync } from 'node:zlib';

function reviewDecisionShape(risks, decision, includeReason = false) {
  return {
    type: 'object',
    properties: { risk: { enum: risks }, decision: { const: decision },
      ...(includeReason ? { reason: { type: 'string' } } : {}) },
    required: ['risk', 'decision', ...(includeReason ? ['reason'] : [])],
    additionalProperties: false,
  };
}

const reviewFormat = {
  type: 'json_schema',
  json_schema: {
    name: 'dsh_auto_review', strict: true,
    schema: {
      type: 'object',
      anyOf: [reviewDecisionShape(['low', 'medium'], 'allow'),
        reviewDecisionShape(['medium', 'high'], 'deny'), reviewDecisionShape(['medium', 'high'], 'deny', true)],
    },
  },
};

async function readRequest(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function writeReviewRequest(req, input) {
  const body = JSON.parse((await readRequest(req)).toString('utf8'));
  body.response_format = reviewFormat;
  input.end(JSON.stringify(body));
}

function prepareMediaRequest(body, knownImages) {
  const hashes = new Set();
  for (const message of body.messages ?? []) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      const url = part.image_url?.url;
      if (part.type !== 'image_url' || typeof url !== 'string'
        || !url.startsWith('data:image/') || url.length > 2_000_000) continue;
      const digest = createHash('sha256').update(url).digest('hex');
      hashes.add(digest);
      if (knownImages.has(digest)) part.image_url.url = 'dsh-media:' + digest;
    }
  }
  return { body, hashes };
}

// The SSH command contains the static helper and transport settings only.
// Prompts, media and tool results travel on stdin. No remote package install.
export async function startBridge(host, {
  modelId, modelPort = 8000, credentialsPath, home, python = 'python3', onSample,
  structuredReview = true, reuseConnection = process.env.DSH_QWEN_REUSE_SSH !== '0',
  imageTransportCache = process.env.DSH_QWEN_IMAGE_TRANSPORT_CACHE !== '0',
} = {}) {
  if (typeof host !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.@-]*$/.test(host)) {
    throw new Error('SSH 主机名无效');
  }
  if (!Number.isInteger(modelPort) || modelPort < 1 || modelPort > 65535) {
    throw new Error('模型端口无效');
  }
  if (typeof modelId !== 'string' || !modelId.trim()) throw new Error('请指定服务端模型 ID');
  const executable = /^(?:(?:\/[a-zA-Z0-9_.-]+)*\/)?python3(?:\.\d+)?$/;
  const venv = /^(?:\/[a-zA-Z0-9_.-]+)*\/python$/;
  if (typeof python !== 'string' || (!executable.test(python) && !venv.test(python))) {
    throw new Error('请指定 python3 或远端 Python 3 的绝对路径');
  }
  if (credentialsPath && (typeof credentialsPath !== 'string' || !/^~?\/[^\r\n\0]+$/.test(credentialsPath))) {
    throw new Error('请指定远端凭据文件的绝对路径或以 ~/ 开头的路径');
  }
  const credentials = credentialsPath ? Buffer.from(credentialsPath, 'utf8').toString('base64') : '-';
  const longSessions = process.env.DSH_QWEN_LONG_SESSION === '0' ? undefined : createLongSessions({
    modelId, delta: reuseConnection && process.env.DSH_QWEN_DELTA !== '0',
    images: imageTransportCache && process.env.DSH_QWEN_NATIVE_IMAGES !== '0',
    onSample: onSample ?? (home && process.env.DSH_QWEN_PERF === '1'
      ? sampleLog(join(home, 'qwen-performance.jsonl')) : undefined),
  });
  const encoder = longSessions?.encoder;
  const modules = encoder ? ['session_delta.py', 'model_request.py'] : ['model_request.py'];
  const source = (await Promise.all(modules.map(name => readFile(new URL(name, import.meta.url), 'utf8')))).join('\n');
  const packed = deflateSync(source).toString('base64');
  const program = `${python} -u -c "import base64,zlib;exec(zlib.decompress(base64.b64decode('${packed}')))" ${credentials}`;
  const token = randomBytes(32).toString('hex');
  const imageCacheId = randomBytes(16).toString('hex');
  const knownImages = new Set();
  const children = new Set();
  let extendedContext = false;
  let usedImageCache = false;
  let session;
  let busy = false;
  let idleTimer;
  const launch = (args, long, stdio = 'pipe') => spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8',
        ...(long ? ['-C', '-o', 'ServerAliveInterval=20'] : []),
        host, `exec ${program} ${args.join(' ')}`], {windowsHide: true, stdio});
  const server = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401).end();
      return;
    }
    if (!['GET /v1/models', 'POST /v1/chat/completions'].includes(req.method + ' ' + req.url)) {
      res.writeHead(404).end();
      return;
    }
    const longRequest = extendedContext && req.method === 'POST';
    const review = structuredReview && req.method === 'POST' && req.headers['x-dsh-qwen-purpose'] === 'auto-review';
    const started = performance.now();
    let turn;
    function send(buffer, media, allowDelta = true) {
      if (res.destroyed || res.writableEnded) return;
      const requestArgs = [req.method, req.url, String(modelPort), ...(longRequest ? ['long'] : []),
        ...(media ? [media.native ? 'uuid' : imageCacheId] : [])];
      if (media && !media.native) usedImageCache = true;
      // One in-flight request per persistent pipe. Parallel requests and
      // reviews still get independent processes. Never replay an ambiguous POST.
      const pooled = reuseConnection && buffer != null && longRequest && !review && !busy
        && (!req.headers['x-dsh-local-purpose'] || req.headers['x-dsh-local-purpose'] === 'main');
      if (pooled) {
        clearTimeout(idleTimer);
        busy = true;
        if (!session || session.killed || session.exitCode !== null || !session.stdin.writable) {
          encoder?.reset();
          session = launch([encoder ? 'session-v2' : 'session'], true);
        }
      }
      const child = pooled ? session : launch(requestArgs, longRequest);
      if (!children.has(child)) {
        children.add(child);
        child.stdin.on('error', () => child.kill());
        child.once('close', () => {
          children.delete(child);
          if (session === child) {
            session = undefined;
            encoder?.reset();
          }
        });
      }
      let header = Buffer.alloc(0);
      let prefillKeepalive;
      let retry = false;
      function fail(message) {
        if (res.destroyed || res.writableEnded) return;
        if (res.headersSent) res.destroy();
        else res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({error: {message}}));
      }
      const onError = () => fail('SSH 模型连接失败');
      child.on('error', onError);
      child.stderr.resume();
      function receive(chunk) {
        if (retry) return;
        if (!res.headersSent) {
          header = Buffer.concat([header, chunk]);
          const newline = header.indexOf(10);
          if (newline === -1 && header.length < 4096) return;
          try {
            const [status, contentType, meta] = JSON.parse(header.subarray(0, newline).toString());
            if (pooled && encoder && allowDelta && status === 409 && meta?.deltaMiss === true) {
              retry = 'delta';
              return;
            }
            if (media?.refill && status === 409 && meta?.nativeImageMiss === true) {
              retry = 'native';
              return;
            }
            if (media?.original && status === 409 && meta?.imageCacheMiss === true) {
              retry = 'legacy';
              knownImages.clear();
              return;
            }
            if (media?.native && status >= 200 && status < 300) media.accept();
            if (media?.hashes && status >= 200 && status < 300) {
              for (const digest of media.hashes) knownImages.add(digest);
              while (knownImages.size > 72) knownImages.delete(knownImages.values().next().value);
            }
            turn?.response();
            res.writeHead(status, { 'content-type': contentType });
            if (longRequest && String(contentType).startsWith('text/event-stream')) {
              res.flushHeaders();
              prefillKeepalive = setInterval(() => {
                if (!res.writableEnded && !res.destroyed && !res.writableNeedDrain) res.write(': keepalive\n\n');
              }, 15_000);
              res.once('close', () => clearInterval(prefillKeepalive));
              res.once('finish', () => clearInterval(prefillKeepalive));
            }
          } catch {
            child.kill();
            return fail('服务器返回了无效的模型响应头');
          }
          chunk = header.subarray(newline + 1);
          header = Buffer.alloc(0);
        }
        if (chunk.length) {
          turn?.observe?.(chunk);
          clearInterval(prefillKeepalive);
          if (!res.write(chunk)) child.stdout.pause();
        }
      }
      let pending = Buffer.alloc(0);
      function onData(chunk) {
        if (!pooled) return receive(chunk);
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        while (pending.length >= 4) {
          const size = pending.readUInt32BE();
          if (size > 65536) return child.kill();
          if (pending.length < size + 4) return;
          if (size === 0) {
            if (pending.length !== 4) return child.kill();
            return finish(0, true);
          }
          receive(pending.subarray(4, size + 4));
          pending = pending.subarray(size + 4);
        }
      }
      child.stdout.on('data', onData);
      const drain = () => child.stdout.resume();
      const disconnect = () => { if (!res.writableEnded) child.kill(); };
      res.on('drain', drain);
      res.on('close', disconnect);
      function finish(code, complete = false) {
        child.off('close', onClose);
        child.off('error', onError);
        child.stdout.off('data', onData);
        if (pooled) {
          busy = false;
          if (!complete) code = 1;
          else {
            child.stdout.resume();
            idleTimer = setTimeout(() => child.stdin.end(), 180000);
            idleTimer.unref();
          }
        }
        res.off('drain', drain);
        res.off('close', disconnect);
        if (retry && code === 0) {
          if (retry === 'delta') return send(buffer, media, false);
          if (retry === 'legacy') return send(media.original, undefined, false);
          const full = media.refill();
          return send(full.buffer, full, false);
        }
        turn?.finish(code === 0 && res.headersSent ? res.statusCode : 502);
        if (code === 0 && res.headersSent) res.end();
        else fail('SSH 模型连接中断');
      }
      const onClose = code => finish(code);
      child.once('close', onClose);
      if (pooled) {
        const frame = encoder?.encode(buffer, allowDelta ? turn?.key : undefined);
        const payload = frame?.payload ?? buffer;
        if (frame) requestArgs.unshift(frame.header);
        const line = Buffer.byteLength(payload) + ' ' + requestArgs.join(' ') + '\n';
        turn?.sent(Buffer.byteLength(payload) + line.length, media?.omitted);
        child.stdin.write(line);
        if (payload.length) child.stdin.write(payload);
      } else if (buffer) {
        turn?.sent(Buffer.byteLength(buffer), media?.omitted);
        child.stdin.end(buffer);
      } else if (review) {
        writeReviewRequest(req, child.stdin).catch(() => {
          fail('DSH 审核请求无法编码为结构化输出');
          child.kill();
        });
      } else {
        req.pipe(child.stdin);
      }
    }
    if ((!imageTransportCache && !reuseConnection && !longSessions) || !longRequest || review) {
      send();
      return;
    }
    void readRequest(req).then(raw => {
      let media;
      try {
        const body = JSON.parse(raw.toString('utf8'));
        turn = longSessions?.begin(req.headers, raw, body, started);
        if (!turn?.nativeImages && imageTransportCache) media = prepareMediaRequest(body, knownImages);
      }
      catch { /* Malformed or unsupported requests still go to the original API. */ }
      if (turn?.media) return send(turn.media.buffer, turn.media);
      if (!media?.hashes.size) send(raw);
      else send(JSON.stringify(media.body), { ...media, original: raw });
    }).catch(() => {
      if (!res.destroyed && !res.headersSent) res.writeHead(400).end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/v1', token,
    setContextWindow(value) {
      extendedContext = Number(value) >= 900_000;
    },
    close() {
      clearTimeout(idleTimer);
      longSessions?.reset();
      server.close();
      server.closeAllConnections();
      for (const child of children) child.kill();
      if (usedImageCache) {
        const cleanup = launch(['clear-image-cache', imageCacheId], false, 'ignore');
        cleanup.on('error', () => {});
        cleanup.unref();
      }
    }
  };
}
