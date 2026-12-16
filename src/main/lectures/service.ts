import { Worker } from 'node:worker_threads';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, unlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { atomicCache, cacheExists, collectCache } from './cache.ts';
import { join } from 'node:path';
import type { Snapshot } from '../../core/types.ts';
import type { ResourceResult } from '../../core/workspace.ts';
import { DEFAULT_LECTURE_REPOSITORY, lectureKey, type LectureBinding, type LectureBody, type LectureConnectInput,
  type LectureConnection, type LectureCourse, type LectureItem, type LecturePage, type LectureRef } from '../../core/lectures.ts';
import type { LectureIndex } from './engine.ts';
import { mirrorReader, parseMirror, type Mirror, type Revision } from './mirror.ts';

interface Options {
  root: string; workerPath: string; wasmPath: string;
  protect: (value: string) => string; unprotect: (value: string) => string;
  isCurrent: (account: number) => boolean; onUpdated: () => void;
  onResources: (account: number, results: ResourceResult[]) => void | Promise<void>;
  demoSnapshot?: () => Snapshot | null;
  /** Deterministic test transport; production uses the platform fetch implementation. */
  fetch?: typeof fetch;
}
interface Stored {
  serverUrl?: string; mirrorRevision?: Revision;
  version: 1; account: number; configured: boolean; repository: string; branch: string; sourceId: string;
  secret?: string; bindings: LectureBinding[]; generations: Record<string, string>;
  reads: Record<string, string>; shards: Record<string, { hash: string; courseIds: string[] }>;
  indexHash?: string; lastSynced?: string; lastCommit?: string; needsRetry?: boolean; pendingResources?: boolean; previousHashes?: string[]; previousManifest?: { indexHash?: string; shards: Stored["shards"]; lastCommit?: string };
}
interface Context {
  mirror?: Mirror;
  account: number; stored: Stored; worker: Rpc; epoch: number; abort: AbortController;
  password?: string; token?: string; courses: LectureCourse[]; error?: string;
  flight?: Promise<LectureConnection>; demo?: boolean; healthy?: boolean;
}
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const message = (error: unknown) => error instanceof Error ? error.message : '课堂笔记同步失败';
export function normalizeSource(repository: string, branch: string): { repository: string; branch: string; sourceId: string } {
  const normalized = repository.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/?$/, '').replace(/\.git$/, '');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(normalized) || normalized.includes('..')) throw new Error('请输入 GitHub 的 用户名/仓库名');
  const ref = branch.trim() || 'data';
  if (ref.length > 200 || /[\s~^:?*\[\\]/.test(ref) || ref.includes('..') || ref.startsWith('/') || ref.endsWith('/')) throw new Error('分支名称无效');
  return { repository: normalized, branch: ref, sourceId: hash(`${normalized.toLowerCase()}\n${ref}`).slice(0, 32) };
}
class Rpc {
  private worker: Worker; private id = 0; private dead = false;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  constructor(path: string, wasmPath: string, sourceId: string) {
    this.worker = new Worker(path, { workerData: { wasmPath, sourceId } });
    this.worker.on('message', (reply: { id: number; value?: unknown; error?: string }) => {
      const p = this.pending.get(reply.id); if (!p) return; this.pending.delete(reply.id);
      if (reply.error) p.reject(new Error(reply.error)); else p.resolve(reply.value);
    });
    this.worker.on('error', error => this.fail(error));
    this.worker.on('exit', () => this.fail(new Error('课堂内容工作线程已结束')));
  }
  call<T>(method: string, ...args: unknown[]): Promise<T> {
    if (this.dead) return Promise.reject(new Error('课堂内容操作已取消'));
    return new Promise<T>((resolve, reject) => { const id = ++this.id; this.pending.set(id, { resolve, reject }); this.worker.postMessage({ id, method, args }); });
  }
  private fail(error: Error) { this.dead = true; for (const p of this.pending.values()) p.reject(error); this.pending.clear(); }
  close() { this.fail(new Error('账号或笔记源已切换，操作已取消')); void this.worker.terminate(); }
}

export class LectureService {
  private contexts = new Map<number, Context>();
  private loading = new Map<number, Promise<Context>>();
  private epoch = 0;
  private connecting = new Set<number>();
  private live = new Set<Context>();
  private options: Options;
  constructor(options: Options) { this.options = options; }
  private accountDir(account: number) {
    if (!Number.isSafeInteger(account) || account < 0) throw new Error('账号无效');
    return join(this.options.root, String(account));
  }
  private guard(ctx: Context) {
    if (ctx.epoch !== this.epoch || ctx.abort.signal.aborted || !this.options.isCurrent(ctx.account)) throw new Error('账号或笔记源已切换，操作已取消');
  }
  private folder(ctx: Context) { return join(this.accountDir(ctx.account), ctx.stored.sourceId); }
  private blob(ctx: Context, digest: string) {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('笔记缓存索引无效');
    return join(this.folder(ctx), `${digest}.enc`);
  }
  private atomic(ctx: Context, path: string, data: string | Uint8Array) {
    this.guard(ctx); mkdirSync(this.folder(ctx), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    try { writeFileSync(temporary, data, { flush: true }); this.guard(ctx); renameSync(temporary, path); }
    finally { if (existsSync(temporary)) unlinkSync(temporary); }
  }
  private persist(ctx: Context, stored = ctx.stored) {
    if (ctx.demo) return;
    const path = join(this.accountDir(ctx.account), 'connection.json');
    const registry = this.registry(ctx.account);
    registry.active = stored.sourceId; registry.sources[stored.sourceId] = stored;
    this.atomic(ctx, path, JSON.stringify(registry));
  }
  private blank(account: number, repository = DEFAULT_LECTURE_REPOSITORY, branch = 'data'): Stored {
    return { version: 1, account, configured: false, ...normalizeSource(repository, branch), bindings: [], generations: {}, reads: {}, shards: {} };
  }
  private validate(s: Stored, account: number): Stored {
    if (s.version !== 1 || s.account !== account || !Array.isArray(s.bindings) || !s.reads || !s.shards || !s.generations ||
        normalizeSource(s.repository, s.branch).sourceId !== s.sourceId) throw new Error('本地课堂笔记配置格式异常，原文件已保留');
    return s;
  }
  private registry(account: number): { version: 2; active?: string; sources: Record<string, Stored> } {
    const path = join(this.accountDir(account), 'connection.json');
    if (!existsSync(path)) return { version: 2, sources: {} };
    const value = JSON.parse(readFileSync(path, 'utf8'));
    if (value.version === 1) { const old = this.validate(value, account); return { version: 2, active: old.sourceId, sources: { [old.sourceId]: old } }; }
    if (value.version !== 2 || !value.sources || (value.active && !value.sources[value.active])) throw Error('本地笔记连接格式异常，原文件已保留');
    for (const [id, source] of Object.entries(value.sources)) if (this.validate(source as Stored, account).sourceId !== id) throw Error('笔记来源索引异常');
    return value;
  }
  private loadStored(account: number, sourceId?: string): Stored | undefined {
    const registry = this.registry(account), id = sourceId ?? registry.active;
    if (id && registry.sources[id]) return structuredClone(registry.sources[id]);
    // Only old installations have per-source files. Preserve them for recovery; never write them again.
    const legacy = sourceId && join(this.accountDir(account), sourceId, 'state.json');
    return legacy && existsSync(legacy) ? this.validate(JSON.parse(readFileSync(legacy, 'utf8')), account) : undefined;
  }
  private make(account: number, stored: Stored): Context {
    const ctx: Context = { account, stored, epoch: this.epoch, abort: new AbortController(), courses: [],
      worker: new Rpc(this.options.workerPath, this.options.wasmPath, stored.sourceId) };
    this.live.add(ctx); return ctx;
  }
  private close(ctx: Context) { ctx.abort.abort(); ctx.worker.close(); ctx.password = undefined; ctx.token = undefined; ctx.mirror = undefined; this.live.delete(ctx); }
  private async context(account: number): Promise<Context> {
    if (!this.options.isCurrent(account)) throw new Error('请先登录当前账号');
    const existing = this.contexts.get(account); if (existing) return existing;
    const pending = this.loading.get(account); if (pending) return pending;
    const epoch = this.epoch;
    const promise = (async () => {
      const demo = this.options.demoSnapshot?.();
      const stored = demo ? this.blank(account, 'demo/classroom') : this.loadStored(account) ?? this.blank(account);
      const ctx = this.make(account, stored);
      try {
        if (demo) {
          ctx.demo = true; ctx.stored.configured = true; ctx.password = 'demo';
          await ctx.worker.call('demo', demo.courses);
          ctx.stored.bindings = demo.courses.slice(0, 4).map(c => ({ icourseCourseId: `demo-${c.id}`, canvasCourseId: c.id }));
          ctx.stored.generations = Object.fromEntries(ctx.stored.bindings.map(b => [b.icourseCourseId, 'demo']));
          ctx.courses = await ctx.worker.call('courses');
        } else if (stored.configured && stored.secret) {
          try {
            const secret = JSON.parse(this.options.unprotect(stored.secret)) as { password: string; token?: string; mirror?: Mirror };
            if (!/^[a-f0-9]{64}$/.test(secret.password)) throw new Error('解锁信息无效');
            if (stored.serverUrl || secret.mirror) {
              if (!secret.mirror || secret.mirror.origin !== stored.serverUrl) throw Error('请重新配置笔记服务器');
              ctx.mirror = parseMirror(secret.mirror.origin, JSON.stringify(secret.mirror));
            } else ctx.token = secret.token;
            ctx.password = secret.password;
            await this.hydrate(ctx);
          } catch (error) { ctx.error = `需要重新解锁课堂笔记：${message(error)}`; ctx.password = undefined; }
        }
        this.guard(ctx); if (epoch !== this.epoch) throw new Error('账号已切换');
        this.contexts.set(account, ctx); return ctx;
      } catch (error) { this.close(ctx); throw error; }
    })();
    this.loading.set(account, promise);
    try { return await promise; } finally { if (this.loading.get(account) === promise) this.loading.delete(account); }
  }
  private public(ctx: Context): LectureConnection {
    return { configured: ctx.stored.configured, serverUrl: ctx.stored.serverUrl, repository: ctx.stored.repository, branch: ctx.stored.branch, sourceId: ctx.stored.sourceId,
      locked: !ctx.password, remembered: !!ctx.stored.secret, syncing: !!ctx.flight, lastSynced: ctx.stored.lastSynced,
      error: ctx.error, courses: ctx.courses, bindings: ctx.stored.bindings };
  }
  async state(account: number): Promise<LectureConnection> { return this.public(await this.context(account)); }
  private async restorePrevious(ctx: Context): Promise<boolean> {
    const previous = ctx.stored.previousManifest;
    if (!previous?.indexHash || !ctx.password) return false;
    await ctx.worker.call('begin', true);
    try {
      const bytes = await readFile(this.blob(ctx, previous.indexHash));
      if (hash(bytes) !== previous.indexHash) return false;
      const index = await ctx.worker.call<LectureIndex>('index', bytes, ctx.password);
      if (!index.shards.length || index.shards.length !== Object.keys(previous.shards).length) return false;
      for (const shard of index.shards) {
        this.guard(ctx);
        if (previous.shards[shard.name]?.hash !== shard.sha256) return false;
        await ctx.worker.call('stageFile', shard.name, this.blob(ctx, shard.sha256), ctx.password, shard.sha256);
      }
      this.guard(ctx);
      await ctx.worker.call('commit');
      return true;
    } catch { this.guard(ctx); return false; }
    finally { await ctx.worker.call('discard'); }
  }
  private async hydrate(ctx: Context) {
    if (!ctx.password) return;
    let indexError: unknown; ctx.healthy = false;
    if (ctx.stored.indexHash) { try {
      const bytes = await readFile(this.blob(ctx, ctx.stored.indexHash));
      if (hash(bytes) !== ctx.stored.indexHash) throw Error('笔记索引缓存损坏，请同步重试');
      await ctx.worker.call('index', bytes, ctx.password);
    } catch (error) { indexError = error; } }
    const errors: string[] = [];
    for (const [name, shard] of Object.entries(ctx.stored.shards)) {
      this.guard(ctx);
      try { await ctx.worker.call('loadFile', name, this.blob(ctx, shard.hash), ctx.password, shard.hash); }
      catch { errors.push(name); }
    }
    if (errors.length && await this.restorePrevious(ctx)) {
      // Only switch the reader. Keep the newest manifest, reads and change baseline for repair.
      ctx.courses = await ctx.worker.call('courses'); this.guard(ctx);
      ctx.error = '笔记缓存损坏，正在阅读上一版完整缓存，请重试同步';
      return;
    }
    ctx.courses = await ctx.worker.call('courses'); this.guard(ctx);
    if (indexError && errors.length === Object.keys(ctx.stored.shards).length) throw indexError;
    ctx.healthy = errors.length === 0 && !indexError;
    if (indexError) ctx.error = '笔记清单缓存损坏，请重试同步；其余缓存仍可阅读';
    if (errors.length) ctx.error = `${errors.length} 个本地分片无法读取，请重试同步；其余缓存仍可使用`;
  }
  async connect(account: number, input: LectureConnectInput): Promise<LectureConnection> {
    if (this.connecting.has(account)) throw new Error('正在连接课堂笔记，请稍候');
    const current = await this.context(account);
    if (this.connecting.has(account)) throw new Error('正在连接课堂笔记，请稍候');
    this.guard(current);
    if (current.demo) return this.public(current);
    if (current.flight) throw Error('请等待同步完成后切换笔记来源');
    const source = normalizeSource(input.repository, input.branch);
    if (!input.studentId.trim() || !input.password) throw new Error('请输入生成笔记时使用的学号和 UIS 密码');
    const cached = this.loadStored(account, source.sourceId);
    const stored = cached ?? this.blank(account, source.repository, source.branch);
    const mirror = input.serverUrl ? parseMirror(input.serverUrl, input.deviceConfig ?? '') : undefined;
    const candidate = this.make(account, { ...stored, configured: true, serverUrl: mirror?.origin });
    candidate.mirror = mirror;
    this.connecting.add(account);
    try {
      candidate.password = await candidate.worker.call('derive', input.studentId.trim(), input.password);
      candidate.token = mirror ? undefined : input.token?.trim() || undefined;
      if (candidate.stored.indexHash) {
        try { await this.hydrate(candidate); } catch { this.guard(candidate); /* A new upstream password may replace the old cache key. */ }
      }
      // Validate credentials against cached encrypted index before allowing offline unlock.
      let offline = false;
      try { await this.download(candidate, false); }
      catch (error) {
        if (!candidate.stored.indexHash || stored.serverUrl !== mirror?.origin ||
            (mirror && current.password && current.stored.sourceId === stored.sourceId)) throw error;
        await this.hydrate(candidate);
        candidate.error = `${candidate.error ?? '已解锁本地缓存'}；在线同步失败：${message(error)}`; offline = true;
      }
      this.guard(candidate);
      if (current.stored.sourceId === candidate.stored.sourceId) candidate.stored.reads = current.stored.reads;
      candidate.stored.secret = input.remember ? this.options.protect(JSON.stringify({ password: candidate.password, token: candidate.token, mirror })) : undefined;
      this.persist(candidate);
      this.close(current);
      this.contexts.set(account, candidate);
      if (!offline && !candidate.stored.needsRetry) try { await this.publishResources(candidate); } catch (error) { this.guard(candidate); candidate.error = `笔记已连接，变化记录保存失败：${message(error)}`; }
      this.options.onUpdated(); return this.public(candidate);
    } catch (error) { this.close(candidate); throw error; }
    finally { this.connecting.delete(account); }
  }
  async disconnect(account: number): Promise<LectureConnection> {
    if (this.connecting.has(account)) throw new Error('正在连接课堂笔记，请稍候再断开');
    const ctx = await this.context(account);
    if (ctx.demo) return this.public(ctx);
    const next = { ...ctx.stored, configured: false, secret: undefined };
    this.persist(ctx, next);
    this.close(ctx); this.contexts.delete(account); this.options.onUpdated();
    return this.state(account);
  }
  private async bytes(ctx: Context, path: string, binary = false, limit = 128 * 1024 * 1024): Promise<Uint8Array> {
    this.guard(ctx);
    const headers: Record<string, string> = { Accept: binary ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (ctx.token) headers.Authorization = `Bearer ${ctx.token}`;
    let response: Response;
    try { response = await (this.options.fetch ?? fetch)(`https://api.github.com/repos/${ctx.stored.repository}/${path}`, {
      headers, signal: AbortSignal.any([ctx.abort.signal, AbortSignal.timeout(45000)]), redirect: 'error' }); }
    catch { this.guard(ctx); throw new Error('无法连接 GitHub，请检查网络后重试'); }
    if (!response.ok) throw new Error(response.status === 404 ? '找不到数据分支或笔记文件；私有仓库请提供只读令牌' :
      response.status === 401 ? 'GitHub 令牌无效，请重新配置' : response.status === 403 || response.status === 429 ? 'GitHub 请求受限，请稍后重试或配置只读令牌' : `GitHub 同步失败（${response.status}）`);
    if (Number(response.headers.get('content-length')) > limit) throw new Error('笔记文件超过支持的大小');
    const reader = response.body?.getReader(); if (!reader) throw new Error('GitHub 返回空响应');
    const chunks: Uint8Array[] = []; let size = 0;
    try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > limit) throw new Error('笔记文件超过支持的大小'); chunks.push(value); } }
    finally { await reader.cancel(); }
    this.guard(ctx); return Buffer.concat(chunks);
  }
  private async json<T>(ctx: Context, path: string): Promise<T> {
    try { return JSON.parse(Buffer.from(await this.bytes(ctx, path, false, 16 * 1024 * 1024)).toString()) as T; }
    catch (error) { if (error instanceof SyntaxError) throw new Error('GitHub 返回的数据格式无效'); throw error; }
  }
  private async githubFiles(ctx: Context, commitId: string) {
    const commit = await this.json<{ tree: { sha: string } }>(ctx, `git/commits/${commitId}`);
    if (!/^[a-f0-9]{40}$/.test(commit.tree?.sha)) throw new Error('GitHub 提交格式无效');
    const tree = await this.json<{ truncated?: boolean; tree: { path: string; sha: string; type: string }[] }>(ctx, `git/trees/${commit.tree.sha}?recursive=1`);
    if (tree.truncated || !Array.isArray(tree.tree)) throw new Error('GitHub 文件目录过大或不完整');
    const entries = new Map(tree.tree.filter(e => e.type === 'blob').map(e => [e.path, e.sha]));
    const indexBlob = entries.get('data/icourse-index.enc');
    if (!indexBlob || !/^[a-f0-9]{40}$/.test(indexBlob)) throw new Error('未找到版本 4 的加密笔记索引，请先运行订阅仓库');
    return { entries, encrypted: await this.bytes(ctx, `git/blobs/${indexBlob}`, true, 4 * 1024 * 1024) };
  }
  private async download(ctx: Context, publish: boolean) {
    const old = ctx.stored;
    const mirror = ctx.mirror && mirrorReader(ctx.mirror, this.options.fetch ?? fetch, ctx.abort.signal);
    const release = await mirror?.latest(old.sourceId, old.mirrorRevision);
    const commitId = release?.revision.commit ?? (await this.json<{ object: { sha: string } }>(ctx,
      `git/ref/heads/${encodeURIComponent(old.branch)}`)).object?.sha;
    if (!/^[a-f0-9]{40}$/.test(commitId)) throw new Error('笔记提交格式无效');
    const hashes = [old.indexHash, ...Object.values(old.shards).map(s => s.hash)].filter((h): h is string => !!h);
    if (old.lastCommit === commitId && (!release || release.index.hash === old.indexHash) &&
        ctx.healthy && !old.needsRetry && await cacheExists(hashes.map(h => this.blob(ctx, h)))) {
      this.guard(ctx); ctx.error = undefined;
      if (release && !publish) ctx.stored.mirrorRevision = release.revision;
      if (publish && old.pendingResources) await this.publishResources(ctx);
      return;
    }
    const { entries, encrypted } = mirror && release
      ? { entries: new Map<string, string>(), encrypted: await mirror.blob(release.index) }
      : await this.githubFiles(ctx, commitId);
    const index = await ctx.worker.call<LectureIndex>('index', encrypted, ctx.password);
    release?.check(index);
    this.guard(ctx);
    await ctx.worker.call('begin');
    try {
      await this.stageDownload(ctx, publish, commitId, index, encrypted, hashes, async shard => {
        if (mirror) return mirror.blob({ hash: shard.sha256, size: shard.size });
        const sha = entries.get(`data/shards/${shard.name}`);
        if (!sha || !/^[a-f0-9]{40}$/.test(sha)) throw new Error('提交中缺少分片');
        return this.bytes(ctx, `git/blobs/${sha}`, true);
      }, release?.revision);
    } catch (error) {
      await ctx.worker.call('discard').catch(() => {});
      throw error;
    }
  }
  private async stageDownload(ctx: Context, publish: boolean, commitId: string,
    index: LectureIndex, encrypted: Uint8Array, hashes: string[],
    fetchShard: (shard: LectureIndex['shards'][number]) => Promise<Uint8Array>, revision?: Revision) {
    const old = ctx.stored;
    const failures: string[] = [], successCourses = new Set<string>();
    const shards = { ...old.shards };
    for (const shard of index.shards) {
      this.guard(ctx);
      try {
        const cache = this.blob(ctx, shard.sha256);
        let courses: string[];
        try { courses = await ctx.worker.call<string[]>('stageFile', shard.name, cache, ctx.password, shard.sha256, ctx.healthy === false); }
        catch {
          this.guard(ctx);
          const bytes = await fetchShard(shard);
          if (bytes.length !== shard.size || hash(bytes) !== shard.sha256) throw new Error('分片大小或校验不符');
          await atomicCache(cache, bytes, () => this.guard(ctx));
          courses = await ctx.worker.call<string[]>('stageFile', shard.name, cache, ctx.password, shard.sha256, ctx.healthy === false);
        }
        this.guard(ctx); shards[shard.name] = { hash: shard.sha256, courseIds: courses };
        for (const id of courses) successCourses.add(id);
      } catch (error) { this.guard(ctx); failures.push(`${shard.name}: ${message(error)}`); }
    }
    if (index.shards.length && failures.length === index.shards.length) throw new Error(`所有笔记分片读取失败：${failures[0]}`);
    const names = new Set(index.shards.map(shard => shard.name));
    const indexHash = hash(encrypted), cache = this.blob(ctx, indexHash);
    if (indexHash !== old.indexHash || !ctx.healthy || !await cacheExists([cache])) await atomicCache(cache, encrypted, () => this.guard(ctx));
    this.guard(ctx);
    // Keep the last complete manifest throughout partial retries, then advance the rollback generation.
    const rotate = ctx.healthy && !old.needsRetry && (failures.length || old.lastCommit !== commitId);
    const previousManifest = rotate ? { indexHash: old.indexHash, shards: old.shards, lastCommit: old.lastCommit } : old.previousManifest;
    const previousHashes = rotate ? hashes : old.previousHashes;
    const courses = await ctx.worker.call<LectureCourse[]>('stageCourses', failures.length ? undefined : [...names]);
    this.guard(ctx);
    const next: Stored = { ...ctx.stored, shards: failures.length ? shards : Object.fromEntries(Object.entries(shards).filter(([name]) => names.has(name))),
      indexHash, lastCommit: commitId, mirrorRevision: revision ?? old.mirrorRevision,
      needsRetry: !!failures.length, pendingResources: true, previousHashes, previousManifest, lastSynced: new Date().toISOString() };
    // Queue commit immediately after the atomic write. Reads queued before it still see the old version.
    if (publish) this.persist(ctx, next);
    ctx.stored = next;
    await ctx.worker.call('commit'); this.guard(ctx);
    ctx.healthy = !failures.length;
    ctx.courses = courses;
    ctx.error = failures.length ? `${failures.length} 个分片同步失败，已保留旧内容。${failures[0]}` : undefined;
    if (publish) await this.publishResources(ctx, successCourses);
    if (!failures.length && publish) {
      await collectCache(this.folder(ctx), [indexHash, ...Object.values(ctx.stored.shards).map(s => s.hash), ...(previousHashes ?? [])], () => this.guard(ctx));
    }
  }
  private async publishResources(ctx: Context, successCourses?: Set<string>) {
    await this.emitResources(ctx, successCourses);
    const old = ctx.stored; ctx.stored = { ...old, pendingResources: false };
    try { this.persist(ctx); } catch (error) { ctx.stored = old; throw error; }
  }
  private async emitResources(ctx: Context, successCourses?: Set<string>) {
    const resources: ResourceResult[] = [];
    for (const binding of ctx.stored.bindings) {
      const items = await ctx.worker.call<{ ref: LectureRef; title: string; hash: string }[]>('resources', [binding.icourseCourseId]);
      resources.push({ courseId: binding.canvasCourseId, kind: 'lecture',
        baselineKey: `${ctx.stored.sourceId}:${binding.icourseCourseId}:${ctx.stored.generations[binding.icourseCourseId]}`,
        status: !successCourses || successCourses.has(binding.icourseCourseId) ? 'success' : 'failed',
        items: items.map(i => ({ id: lectureKey(i.ref), title: i.title, value: i.hash })) });
    }
    this.guard(ctx); await this.options.onResources(ctx.account, resources); this.guard(ctx);
  }
  async sync(account: number): Promise<LectureConnection> {
    const ctx = await this.context(account);
    if (!ctx.stored.configured || ctx.demo || this.connecting.has(account)) return this.public(ctx);
    if (!ctx.password) { ctx.error = '课堂笔记已锁定，请在设置中解锁'; return this.public(ctx); }
    if (ctx.flight) return ctx.flight;
    ctx.flight = (async () => {
      try { await this.download(ctx, true); }
      catch (error) { this.guard(ctx); ctx.error = message(error); }
      finally { ctx.flight = undefined; if (ctx.epoch === this.epoch && !ctx.abort.signal.aborted && this.options.isCurrent(account)) this.options.onUpdated(); }
      return this.public(ctx);
    })();
    this.options.onUpdated(); return ctx.flight;
  }
  async bind(account: number, icourseCourseId: string, canvasCourseId: number | null): Promise<LectureConnection> {
    const ctx = await this.context(account); this.guard(ctx);
    if (ctx.flight || this.connecting.has(account)) throw Error('请等待笔记同步完成后调整关联');
    const parsed = icourseCourseId.match(/(?:course(?:\/|=)|course_id=)(\d+)/i)?.[1] ?? icourseCourseId.trim();
    if (!ctx.courses.some(c => c.id === parsed)) throw new Error('尚未下载该 iCourse 课程，请先同步或检查课程链接');
    if (canvasCourseId !== null && (!Number.isSafeInteger(canvasCourseId) || canvasCourseId < 0)) throw new Error('目标课程无效');
    const old = ctx.stored;
    const existing = old.bindings.find(b => b.icourseCourseId === parsed);
    if ((existing?.canvasCourseId ?? null) === canvasCourseId) return this.public(ctx);
    ctx.stored = { ...old, pendingResources: true, bindings: old.bindings.filter(b => b.icourseCourseId !== parsed), generations: { ...old.generations, [parsed]: randomUUID() } };
    if (canvasCourseId !== null) ctx.stored.bindings.push({ icourseCourseId: parsed, canvasCourseId });
    try { this.persist(ctx); } catch (error) { ctx.stored = old; throw error; }
    if (ctx.healthy !== false) {
      try { await this.publishResources(ctx); } catch (error) { this.guard(ctx); ctx.error = `课程已关联，变化记录保存失败：${message(error)}`; }
    }
    this.options.onUpdated(); return this.public(ctx);
  }
  private async available(account: number): Promise<Context> {
    const ctx = await this.context(account); this.guard(ctx);
    if (!ctx.stored.configured || !ctx.password) throw new Error('请先在设置中连接并解锁课堂笔记');
    return ctx;
  }
  private decorate<T extends LectureItem>(ctx: Context, item: T): T {
    const previous = ctx.stored.reads[lectureKey(item)];
    return { ...item, read: previous === (item.summaryHash || 'empty'), updated: !!previous && previous !== (item.summaryHash || 'empty') };
  }
  async list(account: number, courseId: number, query = '', offset = 0): Promise<LecturePage> {
    const ctx = await this.available(account);
    const ids = ctx.stored.bindings.filter(b => b.canvasCourseId === courseId).map(b => b.icourseCourseId);
    if (!Number.isSafeInteger(offset) || offset < 0 || query.length > 500) throw new Error('课堂笔记查询无效');
    const page = await ctx.worker.call<LecturePage>('list', ids, query, offset); this.guard(ctx);
    return { ...page, items: page.items.map(i => this.decorate(ctx, i)) };
  }
  async detail(account: number, ref: LectureRef): Promise<LectureBody> {
    const ctx = await this.available(account);
    if (ref.sourceId !== ctx.stored.sourceId || !ctx.stored.bindings.some(b => b.icourseCourseId === ref.icourseCourseId)) throw new Error('这条笔记未关联当前账号的课程');
    try { const body = await ctx.worker.call<LectureBody>('body', ref); this.guard(ctx); return this.decorate(ctx, body); }
    catch (error) { this.guard(ctx); ctx.healthy = false; throw error; }
  }
  async read(account: number, ref: LectureRef): Promise<true> {
    const body = await this.detail(account, ref), ctx = await this.available(account), old = ctx.stored;
    this.guard(ctx);
    if (ref.sourceId !== ctx.stored.sourceId || !ctx.stored.bindings.some(b => b.icourseCourseId === ref.icourseCourseId)) throw new Error('笔记源或课程关联已调整，请重新打开笔记');
    ctx.stored = { ...old, reads: { ...old.reads, [lectureKey(ref)]: body.summaryHash || 'empty' } };
    try { this.persist(ctx); } catch (error) { ctx.stored = old; throw error; }
    this.options.onUpdated(); return true;
  }
  reset(): void {
    this.epoch++; for (const ctx of this.live) this.close(ctx);
    this.contexts.clear(); this.loading.clear(); this.connecting.clear();
  }
  dispose(): void { this.reset(); }
}
