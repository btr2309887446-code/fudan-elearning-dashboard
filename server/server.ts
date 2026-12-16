import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { hashPattern, maxBlob, maxEnvelope, publicKey, sha256, validateEnvelope,
  type BlobInfo, type Envelope, type ServerConfig } from './protocol.ts';

type Releases = { current?: Envelope; previous?: Envelope };
function fail(code: number): never { throw Object.assign(Error('request rejected'), { status: code }); }
function lengthOf(req: IncomingMessage, limit: number) {
  const size = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(size) || size < 1) fail(411);
  if (size > limit) fail(413);
  return size;
}
async function atomic(path: string, data: IncomingMessage | string, digest?: string) {
  const temp = path + '.' + randomUUID() + '.tmp';
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(data);
      await file.sync();
    } finally { await file.close(); }
    if (digest && !(await validFile(temp, digest))) fail(422);
    await rename(temp, path);
  } finally { await unlink(temp).catch(() => {}); }
}
async function validFile(path: string, hash: string, size?: number) {
  try {
    const info = await stat(path);
    if (!info.isFile() || (size !== undefined && size !== info.size) ||
        info.size < 32 || info.size % 16 || info.size > maxBlob) return false;
    const digest = createHash('sha256');
    const stream = createReadStream(path);
    let first = true;
    for await (const part of stream) {
      if (first && part.subarray(0, 8).toString() !== 'Salted__') return false;
      first = false; digest.update(part);
    }
    return digest.digest('hex') === hash;
  } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
}
function range(header: string, size: number): [number, number] {
  const parts = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!parts || (!parts[1] && !parts[2])) fail(416);
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]));
  const end = parts[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1;
  if (start > end || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) fail(416);
  return [start, end];
}

export async function createMirror(folder: string, config: ServerConfig) {
  const readers = new Set(Object.values(config.readers));
  publicKey(config.publicKey);
  if (!/^[a-f0-9]{32}$/.test(config.sourceId) || !readers.size || readers.has(config.publisherHash) ||
      ![...readers, config.publisherHash].every(h => typeof h === 'string' && hashPattern.test(h))) throw Error('服务器配置无效');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const state = join(folder, 'releases.json');
  const pathFor = (hash: string) => join(folder, hash + '.enc');
  const validate = (e: Envelope) => validateEnvelope(e, config.sourceId, config.publicKey);
  let releases: Releases = {};
  try {
    releases = JSON.parse(await readFile(state, 'utf8'));
    validate(releases.current!);
    if (releases.previous) validate(releases.previous);
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }

  function published() {
    const objects = new Map<string, BlobInfo>();
    for (const entry of [releases.current, releases.previous]) {
      if (!entry) continue;
      const m = validate(entry);
      for (const blob of [m.index, ...m.shards]) objects.set(blob.hash, blob);
    }
    return objects;
  }
  let objects = published();
  async function collect() {
    for (const name of await readdir(folder)) {
      if (!/^(?:[a-f0-9]{64}\.enc|(?:[a-f0-9]{64}\.enc|releases\.json)\.[a-f0-9-]{36}\.tmp)$/.test(name)) continue;
      if (name.endsWith('.enc') && objects.has(name.slice(0, 64))) continue;
      const file = join(folder, name);
      // Leave unfinished uploads available for a retry for at least one day.
      if ((await stat(file)).mtimeMs < Date.now() - 86400000) await unlink(file);
    }
  }
  async function publish(req: IncomingMessage) {
    lengthOf(req, maxEnvelope);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let envelope: Envelope, manifest;
    try {
      const { payload, signature } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      envelope = { payload, signature };
      manifest = validate(envelope);
    } catch { fail(422); }
    const current = releases.current;
    if (current && current.payload !== envelope.payload && validate(current).sequence >= manifest.sequence) fail(409);
    for (const blob of [manifest.index, ...manifest.shards]) {
      if (!await validFile(pathFor(blob.hash), blob.hash, blob.size)) fail(422);
    }
    if (current?.payload === envelope.payload) return;
    const next = { current: envelope, previous: current };
    await atomic(state, JSON.stringify(next));
    releases = next; objects = published();
    await collect().catch(() => console.warn('缓存回收失败，已发布的版本不受影响'));
  }

  // Single writer per data directory. GETs see the old snapshot until rename succeeds.
  let writing = false;
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = req.url ?? '', method = req.method;
    const latest = url === '/v1/latest';
    const hash = /^\/v1\/blobs\/([0-9a-f]{64})$/.exec(url)?.[1];
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    const id = token && sha256(token);
    const publisher = id === config.publisherHash;
    if (!id || (!publisher && !readers.has(id))) fail(401);
    if (!latest && !hash) fail(404);
    if (method === 'PUT') {
      if (!publisher) fail(403);
      if (writing) fail(409);
      writing = true;
      try {
        if (hash) {
          lengthOf(req, maxBlob);
          await atomic(pathFor(hash), req, hash);
        } else await publish(req);
      } finally { writing = false; }
      res.writeHead(204).end(); return;
    }
    if (method !== 'GET' && method !== 'HEAD') fail(405);
    if (publisher) {
      if (method !== 'HEAD' || !hash) fail(403);
      if (!await validFile(pathFor(hash), hash)) fail(404);
      res.writeHead(200).end(); return;
    }
    const blob = hash && objects.get(hash);
    const entry = releases.current;
    if (hash ? !blob : !entry) fail(404);
    const etag = '"' + (hash || sha256(entry!.payload)) + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return; }
    if (!hash || !blob) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(entry)); return;
    }
    const path = pathFor(hash), size = blob.size;
    if ((await stat(path)).size !== size) fail(503);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'application/octet-stream');
    const partial = req.headers.range && (!req.headers['if-range'] || req.headers['if-range'] === etag);
    if (partial) res.setHeader('Content-Range', 'bytes */' + size);
    const [start, end] = partial ? range(req.headers.range!, size) : [0, size - 1];
    if (partial) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
    res.writeHead(partial ? 206 : 200, { 'Content-Length': end - start + 1 });
    if (method === 'HEAD') { res.end(); return; }
    await pipeline(createReadStream(path, { start, end }), res);
  }
  return createServer({ requestTimeout: 300000 }, (req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(error.status ?? 500, { 'Cache-Control': 'no-store' }).end();
    });
  });
}

if (import.meta.main) {
  const [file, folder] = process.argv.slice(2);
  if (!file || !folder) throw Error('用法：node server/server.ts <server.json> <数据目录>');
  const server = await createMirror(folder, JSON.parse(await readFile(file, 'utf8')));
  server.listen(Number(process.env.PORT ?? 8787), '127.0.0.1', () => console.log('加密笔记服务已启动，仅监听本机回环地址'));
}
