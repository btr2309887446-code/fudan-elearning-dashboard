import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMirror } from '../server/server.ts';
import { generate } from '../server/init.ts';
import { publish } from '../server/publish.ts';
import { sha256, type Envelope } from '../server/protocol.ts';
import { LectureService } from '../src/main/lectures/service.ts';
import { validateIpc } from '../src/main/ipc-security.ts';
import type { LectureConnectInput, LectureRef } from '../src/core/lectures.ts';

export async function testMirror(root: string, input: LectureConnectInput, service: LectureService, ref: LectureRef,
  files: Map<string, { bytes: Buffer }>, update: () => void, route: (fetch?: typeof globalThis.fetch) => void) {
  const repo = join(root, 'fake-upstream'), storage = join(root, 'mirror');
  mkdirSync(join(repo, 'data', 'shards'), { recursive: true });
  let sequence = 1770000000;
  function git(...args: string[]) {
    execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'user.name=Fixture',
      '-c', 'user.email=test@example.invalid', ...args], { cwd: repo, env: { ...process.env, GIT_COMMITTER_DATE: sequence + ' +0000' } });
  }
  git('init', '-q', '-b', input.branch);
  function commit() {
    for (const [name, file] of files) writeFileSync(join(repo, name), file.bytes);
    git('add', 'data'); git('commit', '-q', '-m', 'synthetic');
    sequence++;
  }
  commit();
  const keys = generate(input.repository, input.branch);
  let server = await createMirror(storage, keys.server);
  async function listen() {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    return 'http://127.0.0.1:' + address.port;
  }
  async function stop() { server.close(); await once(server, 'close'); }
  let origin = await listen();
  const push = () => publish(origin, keys.publisher, input.repository, input.branch, repo);
  const read = (path = 'latest', headers = {}) => fetch(origin + '/v1/' + path,
    { headers: { Authorization: 'Bearer ' + keys.phone.token, ...headers } });
  const put = (body: string | Buffer, path = 'latest', token = keys.publisher.token) => fetch(origin + '/v1/' + path,
    { headers: { Authorization: 'Bearer ' + token }, method: 'PUT', body });
  const connect = { ...input, serverUrl: 'https://mirror.invalid', deviceConfig: JSON.stringify(keys.windows) };
  const requests: string[] = [];
  let replay: Envelope | undefined;
  try {
    assert.equal((await fetch(origin + '/v1/latest')).status, 401);
    assert.equal((await read()).status, 404);
    assert.equal((await put('not a release', 'latest', keys.phone.token)).status, 403);
    assert.equal((await put(Buffer.alloc(32), 'blobs/' + '0'.repeat(64))).status, 422);
    assert.equal((await push()).uploaded, files.size);
    assert.equal((await push()).uploaded, 0);
    const response = await read();
    const first = await response.json() as Envelope;
    const m = JSON.parse(first.payload);
    assert.equal((await read('latest', { 'If-None-Match': response.headers.get('etag') })).status, 304);
    const path = 'blobs/' + m.index.hash;
    const part = await read(path, { Range: 'bytes=0-7' });
    assert.equal(part.status, 206); assert.equal(await part.text(), 'Salted__');
    assert.equal((await read(path, { Range: 'bytes=999999-' })).status, 416);
    assert.equal((await put(JSON.stringify({ ...first, payload: first.payload + ' ' }))).status, 422);
    const payload = JSON.stringify({ ...m, sequence: m.sequence + 1, index: { ...m.index, hash: '1'.repeat(64) } });
    const privateKey = createPrivateKey({ key: Buffer.from(keys.publisher.privateKey, 'base64'), type: 'pkcs8', format: 'der' });
    assert.equal((await put(JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') }))).status, 422);
    assert.deepEqual(await (await read()).json(), first, 'incomplete publish leaves previous release intact');
    route(async (url, init) => {
      const u = new URL(String(url));
      assert.equal(u.origin, connect.serverUrl);
      assert.equal(init?.redirect, 'error'); assert.equal(init?.credentials, 'omit');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + keys.windows.token);
      requests.push(u.pathname);
      return replay ? Response.json(replay) : fetch(origin + u.pathname, init);
    });
    validateIpc('lectures:connect', [1, connect]);
    assert.throws(() => validateIpc('lectures:connect', [1, { ...connect, token: 'github-test' }]));
    await assert.rejects(service.connect(1, { ...connect, serverUrl: 'http://mirror.invalid' }));
    const connected = await service.connect(1, connect);
    assert.equal(connected.error, undefined);
    assert.equal(connected.bindings.length, 2);
    assert.equal(connected.sourceId, ref.sourceId);
    assert(!JSON.stringify(connected).includes(keys.windows.token));
    assert((await service.detail(1, ref)).updated);
    replay = { ...first, payload: first.payload + ' ' };
    await assert.rejects(service.connect(1, connect), /签名/);
    replay = undefined;
    service.reset(); requests.length = 0;
    assert.equal((await service.sync(1)).error, undefined);
    assert.deepEqual(requests, ['/v1/latest']);
    update(); commit();
    assert.equal((await push()).uploaded, 2, 'only changed index and shard uploaded');
    assert.equal((await put(JSON.stringify(first))).status, 409);
    await stop(); server = await createMirror(storage, keys.server); origin = await listen();
    assert.equal(sha256(Buffer.from(await (await read(path)).arrayBuffer())), m.index.hash);
    assert.equal((await service.sync(1)).error, undefined);
    assert.equal((await service.detail(1, ref)).summary, '镜像更新0');
    replay = first;
    assert.match((await service.sync(1)).error!, /旧版本/);
    replay = { ...first, payload: first.payload + ' ' };
    assert.match((await service.sync(1)).error!, /签名/);
    replay = undefined;
    await stop();
    assert((await service.sync(1)).error);
    service.reset();
    assert.equal((await service.detail(1, ref)).summary, '镜像更新0');
    route();
    const back = await service.connect(1, input);
    assert(!back.serverUrl && !back.error && back.bindings.length === 2);
    assert.equal((await service.detail(1, ref)).summary, '镜像更新0');
    console.log('Mirror: signed publication, device isolation, incremental sync, HTTP range, replay, rollback, offline and route switching passed.');
  } finally { route(); if (server.listening) await stop(); }
}
