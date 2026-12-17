import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { startBridge } from './bridge.mjs';

// Keep these fixtures independent of the user's optional runtime switches.
for (const key of ['LONG_SESSION', 'DELTA', 'NATIVE_IMAGES', 'REUSE_SSH', 'IMAGE_TRANSPORT_CACHE']) {
  delete process.env['DSH_QWEN_' + key];
}

// Exercise both ends of the pipe, without contacting an SSH host or model.
const echo = `
class Echo:
    sock = None
    status = 200
    def __init__(self, host, port, **kwargs):
        assert host == '127.0.0.1' and port == 8808
    def request(self, method, path, body, headers):
        assert headers['Authorization'] == "Bearer " + "test-" + "only"
        if method == "GET":
            self.body = b'{"data":[{"id":"sample-model"}]}'
            return
        self.body = body
        value = json.loads(body)
        if value.get('crash'):
            os._exit(1)
        if value.get('reject'):
            self.status = 400
            self.body = json.dumps({'error': {'message': 'An unrelated error'}}).encode()
        if value.get('evict') and b'"image_url":null' in body:
            self.status = 400
            self.body = json.dumps({'error': {'message': 'Cache miss for image at index 0, 1 but data is not provided.'}}).encode()
    def getresponse(self): return self
    def getheader(self, *args): return 'application/json'
    def read1(self, size):
        chunk, self.body = self.body[:size], self.body[size:]
        return chunk
    read = read1
    def close(self): pass
http.client.HTTPConnection = Echo
import io
Path.is_file = lambda *a, **kw: True
Path.open = lambda *a, **kw: io.StringIO("API_KEY=unused\\nVLLM_API_KEY=test-only\\n")
`;

test('sequential, parallel, review and failed SSH requests remain isolated', async t => {
  const spawn = childProcess.spawn;
  let launched = 0;
  t.mock.method(childProcess, 'spawn', (bin, args, opts) => {
    assert.equal(bin, 'ssh');
    assert.equal(args.at(-2), 'test-host');
    const command = args.at(-1);
    const [, encoded, path, tail] = command.match(
      /^exec python3 -u -c "[^"]*b64decode\('([a-zA-Z0-9+/=]+)'\)\)\)" (\S+) (.+)$/);
    assert.equal(Buffer.from(path, 'base64').toString(), '~/dir with spaces/example.env');
    const source = inflateSync(Buffer.from(encoded, 'base64')).toString()
      .replace('if __name__ == "__main__":', echo + '\nif __name__ == "__main__":');
    launched++;
    return spawn(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
      ['-u', '-c', source, path, ...tail.split(' ')], opts);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const samples = [];
  const bridge = await startBridge('test-host', {
    modelId:'sample-model', modelPort: 8808, credentialsPath:'~/dir with spaces/example.env',
    onSample: sample => samples.push(sample),
  });
  t.after(() => bridge.close());
  assert.equal((await fetch(bridge.url + '/models')).status, 401);
  const options = {headers:{authorization: 'Bearer ' + bridge.token}};
  assert.equal((await fetch(bridge.url + '/other', options)).status, 404);
  const listing = await fetch(bridge.url + '/models', options);
  assert.deepEqual(await listing.json(), { data:[{id:'sample-model'}] });
  bridge.setContextWindow(1000000);
  async function post(body, headers = {}) {
    const reply = await fetch(bridge.url + '/chat/completions', {
      method: 'POST', headers: { authorization: 'Bearer ' + bridge.token, ...headers },
      body: JSON.stringify(body),
    });
    return [reply.status, await reply.json()];
  }
  for (let i = 0; i < 16; i++) {
    const data = { i, content: 'a中\n'.repeat(i * 9500) };
    assert.deepEqual(await post(data), [200, data]);
  }
  assert.equal(launched, 2);
  await Promise.all([1, 2, 3].map(async n => assert.deepEqual(await post({ n }), [200, { n }])));
  const [, review] = await post({}, { 'x-dsh-qwen-purpose': 'auto-review' });
  assert.equal(review.response_format.type, 'json_schema');
  assert.equal((await post({ crash: true }))[0], 502);
  assert.deepEqual(await post({ again: true }), [200, { again: true }]);

  const headers = { 'x-dsh-local-session': 'a'.repeat(32), 'x-dsh-local-purpose': 'main' };
  const request = { model: 'sample-model', messages: [{ role: 'user', content: '汉'.repeat(42000) }] };
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(await post(request, headers), [200, request]);
    request.messages.push({ role: 'user', content: String(i) });
  }
  assert.ok(samples.at(-1).sentBytes < 17000);
  assert.equal(samples.at(-1).change, 'append');
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } };
  request.messages.push({ role: 'user', content: [image, image] });
  const [, first] = await post(request, headers);
  const [, ref] = await post(request, headers);
  assert.deepEqual(first.messages.at(-1).content[0].image_url, image.image_url);
  assert.equal(ref.messages.at(-1).content[0].image_url, null);
  assert.equal(samples.at(-1).reusedImages, 2);
  const [, restored] = await post({ ...request, evict: true }, headers);
  assert.deepEqual(restored, { ...first, evict: true });
  assert.equal(samples.at(-1).attempts, 2);
  assert.deepEqual(await post({ ...request, reject: true }, headers),
    [400, { error: { message: 'An unrelated error' } }]);
  assert.equal(samples.at(-1).attempts, 1);
  assert.equal(JSON.stringify(samples).includes(headers['x-dsh-local-session']), false);
});

test('reject unsafe or ambiguous settings before a listener is started', async () => {
  for (const host of ['', null, undefined, '-E', 'host other', 'host;exit']) {
    await assert.rejects(startBridge(host, {modelId:'example'}), /主机名/);
  }
  await assert.rejects(startBridge('server'), /模型 ID/);
  for (const setting of [{modelPort:0}, {modelPort:65536}, {modelPort:'8000'}, {python:'sh'},
    {python:'python3; exit'}, {credentialsPath:'relative.env'}, {credentialsPath:'/etc/\nenv'}]) {
    await assert.rejects(startBridge('server', {modelId:'example', ...setting}));
  }
});
