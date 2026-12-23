import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { readdir, readFile, lstat } from 'node:fs/promises';
import { join, parse } from 'node:path';
import type { Snapshot } from '../../core/types.ts';
import { lectureKey, type LectureBody, type LectureConnection, type LectureItem, type LectureRef } from '../../core/lectures.ts';
import type { ResourceResult } from '../../core/workspace.ts';
import { atomicJson } from '../workspace-store.ts';

type Options = {
  root: string;
  current(): Snapshot | null;
  onUpdated(): void;
  onResources(id: number, resources: ResourceResult[]): void;
};
type Entry = { file: string; item: LectureItem; modified: number };
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const MAX_BYTES = 1024 * 1024;

/** Only immediate UTF-8 text files under the current account/course are eligible.
 * Renderer references are opaque hashes, never paths. No background watcher. */
export class LectureService {
  private options: Options;
  private index = new Map<number, Entry[]>();
  private epoch = 0;
  private owner?: number;
  private marks: Record<string, string> = {};
  constructor(options: Options) { this.options = options; }
  reset() { this.epoch++; this.index.clear(); this.owner = undefined; this.marks = {}; }
  dispose() { this.reset(); }

  private account(id: number, epoch = this.epoch) {
    const snapshot = this.options.current();
    if (!snapshot || snapshot.profile.id !== id || epoch !== this.epoch || !Number.isSafeInteger(id))
      throw Error('账号已切换');
    if (id !== this.owner) {
      this.reset();
      this.owner = id;
      const path = this.markPath(id);
      if (existsSync(path)) this.marks = JSON.parse(readFileSync(path, 'utf8'));
    }
    return snapshot;
  }
  private markPath(id: number) { return join(this.options.root, String(id), 'read.json'); }
  private directory(id: number, course: number) {
    const found = this.account(id).courses.find(c => c.id === course);
    if (!found || !Number.isSafeInteger(course)) throw Error('无此课程');
    let dir = this.options.root;
    for (const part of ['', String(id), String(course)]) {
      dir = join(dir, part);
      if (existsSync(dir) && lstatSync(dir).isSymbolicLink()) throw Error('笔记目录不支持链接');
    }
    return {dir, found};
  }
  folder(id: number, course: number) {
    const {dir} = this.directory(id, course);
    mkdirSync(dir, {recursive:true});
    return dir;
  }

  async state(id: number): Promise<LectureConnection> {
    const {courses} = this.account(id);
    return {
      configured:true, locked:false, syncing:false, sourceId:'local-' + id,
      bindings:courses.map(c => ({icourseCourseId:String(c.id), canvasCourseId:c.id})),
      courses:courses.map(c => ({id:String(c.id), title:c.displayName, teacher:'', terms:[c.termName]})),
    };
  }

  private async text(file: string) {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw Error('仅支持不超过 1 MiB 的普通文件');
    return new TextDecoder('utf-8', {fatal:true}).decode(await readFile(file));
  }
  private async scan(id: number, course: number, refresh = false) {
    const {dir, found} = this.directory(id, course);
    const epoch = this.epoch;
    const previous = this.index.get(course);
    if (!refresh && previous) return previous;
    const entries: Entry[] = [];
    if (existsSync(dir)) {
      for (const f of await readdir(dir, {withFileTypes:true})) {
        if (!f.isFile() || !/\.(md|txt)$/i.test(f.name)) continue;
        this.account(id, epoch);
        const file = join(dir, f.name);
        const stat = await lstat(file);
        if (!stat.isFile()) continue;
        if (stat.size > MAX_BYTES) throw Error('单份笔记不能超过 1 MiB：' + f.name);
        const lectureId = digest(String(course) + '/' + f.name);
        let summaryHash: string;
        try { summaryHash = digest(await this.text(file)); }
        catch { throw Error('请检查文件是否为 UTF-8 文本：' + f.name); }
        const mark = this.marks[lectureId];
        entries.push({file, modified:stat.mtimeMs, item:{
          sourceId:'local-' + id, icourseCourseId:String(course), lectureId,
          date:stat.mtime.toISOString(), title:parse(f.name).name, teacher:'', courseTitle:found.displayName,
          summaryHash, read:mark === summaryHash, updated:!!mark && mark !== summaryHash,
          hasSummary:stat.size > 0, hasTranscript:false, pptCount:0,
        }});
      }
    }
    this.account(id,epoch);
    entries.sort((a,b) => b.modified - a.modified);
    this.index.set(course,entries);
    return entries;
  }

  async list(id: number, course: number, query = '', offset = 0) {
    const items = (await this.scan(id,course)).map(e => e.item)
      .filter(i => i.title.toLowerCase().includes(query.trim().toLowerCase()));
    return {items:items.slice(offset,offset+50), total:items.length, offset};
  }
  private async entry(id: number, ref: LectureRef) {
    const entries = await this.scan(id, Number(ref.icourseCourseId));
    const entry = entries.find(e => lectureKey(e.item) === lectureKey(ref));
    if (!entry) throw Error('本机笔记不存在，请刷新笔记');
    return entry;
  }
  async detail(id: number, ref: LectureRef): Promise<LectureBody> {
    const entry = await this.entry(id,ref);
    const epoch = this.epoch;
    const summary = await this.text(entry.file);
    this.account(id,epoch);
    if (digest(summary) !== entry.item.summaryHash) throw Error('本机笔记已更改，请刷新笔记');
    return {...entry.item, summary, transcript:'', pages:[]};
  }
  async read(id: number, ref: LectureRef) {
    const {item} = await this.entry(id,ref);
    this.account(id);
    const marks = {...this.marks, [item.lectureId]:item.summaryHash};
    atomicJson(this.markPath(id),marks,false);
    this.marks = marks;
    item.read = true;
    item.updated = false;
    return true;
  }
  async sync(id: number) {
    const {courses} = this.account(id);
    const epoch = this.epoch;
    const results: ResourceResult[] = [];
    const errors: string[] = [];
    for (const course of courses) {
      this.account(id,epoch);
      try {
        const entries = await this.scan(id,course.id,true);
        results.push({courseId:course.id, kind:'lecture', status:'success', baselineKey:'local',
          items:entries.map(({item}) => ({id:lectureKey(item),title:item.title,value:item.summaryHash}))});
      } catch (error) { errors.push(String(error)); }
    }
    this.account(id,epoch);
    this.options.onResources(id,results);
    this.options.onUpdated();
    if (errors.length) throw Error(errors[0]);
    return this.state(id);
  }
}
