import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyWorkspace, mutateWorkspace } from '../src/core/workspace.ts';
import { emptyReview, previewSchedule, reviewedMinutes, validDay, type ReviewPlan, type ReviewAction } from '../src/core/review.ts';
import { WorkspaceStore } from '../src/main/workspace-store.ts';
import { parseReviewSuggestions, ReviewAI, splitSummary } from '../src/main/review-ai.ts';
import type { LectureBody } from '../src/core/lectures.ts';
import { buildSnapshot } from '../src/core/aggregate.ts';
import { CanvasError } from '../src/core/errors.ts';
import type { CanvasClient } from '../src/core/canvas.ts';

let next = 0; const uuid = () => `test-${++next}`, now = '2026-11-08T08:00:00+08:00';
let data = emptyWorkspace(42);
const apply = (action: Omit<ReviewAction, 'revision'> | any) => { data = mutateWorkspace(data, { type: 'review', action: { ...action, revision: data.review?.revision ?? 0 } }, uuid, now); };
const plan = (id: string, courseId: number, examDate: string | null, minutes = 100): ReviewPlan => ({ id, courseId, title: `计划 ${id}`, examDate, items: [{ id: `${id}-i`, title: '边界条件', notes: '', minutes, extraMinutes: 0, mastery: 'unassessed', questions: [{ question: '如何应用边界条件？', answer: '由连续性推导。' }], sources: [] }] });
apply({ kind: 'plan', plan: plan('later', 2, '2026-11-11') });
apply({ kind: 'plan', plan: plan('soon', 1, '2026-11-10') });
const preview = previewSchedule(data, '2026-11-08', Date.parse(now));
assert.equal(preview.slots[0].planId, 'soon');
assert.equal(preview.slots[0].allocations[0].minutes, 60);
assert.equal(preview.shortages[0].minutes, 20);
for (const date of new Set(preview.slots.map(s => s.date))) assert(preview.slots.filter(s => s.date === date).reduce((n, s) => n + s.allocations.reduce((n, a) => n + a.minutes, 0), 0) <= 60);
apply({ kind: 'schedule', start: '2026-11-08' });
const count = data.series.length, ids = data.series.map(s => s.id);
apply({ kind: 'schedule', start: '2026-11-08' });
assert.equal(data.series.length, count); assert.deepEqual(data.series.map(s => s.id), ids);
const groupedData = emptyWorkspace(44); groupedData.review = emptyReview(); groupedData.review.plans = [plan('a', 1, '2026-11-10', 20), plan('b', 1, '2026-11-10', 20)];
const grouped = mutateWorkspace(groupedData, { type: 'review', action: { kind: 'schedule', start: '2026-11-08', revision: 0 } }, uuid, now);
assert.equal(grouped.series.length, 1); assert.equal(grouped.review!.slots.length, 2);
const removedOne = mutateWorkspace(grouped, { type: 'review', action: { kind: 'remove', planId: 'a', revision: 1 } }, uuid, now);
assert.equal(removedOne.series.length, 1); assert.equal(removedOne.series[0].reviewSource!.planId, 'b');
const first = data.review!.slots[0];
// Changing only the finish time must be visible before confirmation.
const retimed = mutateWorkspace(grouped, { type: 'review', action: { kind: 'budget', budget: grouped.review!.budget, finishTime: '20:00', revision: 1 } }, uuid, now);
assert.equal(previewSchedule(grouped, '2026-11-08', Date.parse(now)).changes.moved, 0);
const retimePreview = previewSchedule(retimed, '2026-11-08', Date.parse(now));
assert.equal(retimePreview.changes.moved, 2);
assert.equal(retimePreview.changes.added, 0); assert.equal(retimePreview.changes.removed, 0);
const rescheduled = mutateWorkspace(retimed, { type: 'review', action: { kind: 'schedule', start: retimePreview.start, revision: retimePreview.revision } }, uuid, now);
assert.equal(rescheduled.series[0].dueAt, '2026-11-08T20:00:00+08:00');
assert.equal(previewSchedule(rescheduled, '2026-11-08', Date.parse(now)).changes.moved, 0);
for (const protection of ['pending', 'locked', 'completed']) {
  let protectedData = clone(retimed);
  if (protection === 'locked') protectedData = mutateWorkspace(protectedData, { type: 'review', action: { kind: 'lock', slotId: protectedData.review!.slots[0].id, locked: true, revision: 2 } }, uuid, now);
  if (protection === 'completed') protectedData = mutateWorkspace(protectedData, { type: 'complete', items: [{ seriesId: protectedData.series[0].id, key: 'single' }], completed: true }, uuid, now);
  const before = clone(protectedData.series[0]);
  const after = mutateWorkspace(protectedData, { type: 'review', action: { kind: 'remove', planId: 'a', revision: protectedData.review!.revision } }, uuid, now);
  assert.equal(after.series.length, 1); assert.equal(after.series[0].dueAt, before.dueAt, protection);
  assert.equal(after.series[0].id, before.id); assert.deepEqual(after.series[0].exceptions, before.exceptions);
  assert.equal(after.series[0].reviewSource!.planId, 'b'); assert(after.series[0].title.includes('20 分钟'));
  if (protection === 'locked') assert(after.review!.slots[0].locked);
}
data = mutateWorkspace(data, { type: 'complete', items: [{ seriesId: first.taskId, key: 'single' }], completed: true }, uuid, now);
assert.equal(reviewedMinutes(data, first.planId, 'soon-i'), 60);
assert.equal(data.review!.plans.find(p => p.id === 'soon')!.items[0].mastery, 'unassessed');
assert.throws(() => mutateWorkspace(data, { type: 'review', action: { kind: 'schedule', start: '2026-11-08', revision: preview.revision } }, uuid, now), /变化/);
apply({ kind: 'lock', slotId: data.review!.slots[1].id, locked: true });
const locked = clone(data.review!.slots[1]);
apply({ kind: 'schedule', start: '2026-11-08' });
assert.deepEqual(data.review!.slots.find(s => s.id === locked.id), locked);
assert(data.series.find(s => s.id === first.taskId)!.exceptions.single.completed);
data = mutateWorkspace(data, { type: 'complete', items: [{ seriesId: first.taskId, key: 'single' }], completed: false }, uuid, now);
assert.equal(reviewedMinutes(data, first.planId, 'soon-i'), 0);
apply({ kind: 'plan', plan: plan('undated', 3, null) });
apply({ kind: 'plan', plan: plan('past', 4, '2026-11-07') });
assert(previewSchedule(data, '2026-11-08', Date.parse(now)).shortages.some(s => s.reason === '未设置考试日期'));
assert(previewSchedule(data, '2026-11-08', Date.parse(now)).shortages.some(s => s.reason === '考试前已无可用日期'));
assert(!validDay('2026-02-29')); assert(validDay('2028-02-29'));
assert.throws(() => previewSchedule(data, '2026-11-07', Date.parse(now)), /今天/);
const late = previewSchedule(data, '2026-11-08', Date.parse('2026-11-08T22:00:00+08:00'));
assert(late.slots.every(s => s.date > '2026-11-08'));
const earlyPreview = previewSchedule(data, '2026-11-08', Date.parse(now));
assert.throws(() => mutateWorkspace(data, { type: 'review', action: { kind: 'schedule', start: earlyPreview.start, revision: earlyPreview.revision, expected: JSON.stringify(earlyPreview.slots) } }, uuid, '2026-11-08T22:00:00+08:00'), /时间已变化/);
const normal = { title: '普通任务', notes: '', courseId: null, dueAt: null, repeat: 'none' as const, weekdays: [], endDate: null, checklist: [], reminders: [] };
data = mutateWorkspace(data, { type: 'save', draft: normal }, uuid, now);
apply({ kind: 'remove', planId: 'soon' }); assert(data.series.some(s => s.title === '普通任务'));
const store = new WorkspaceStore(mkdtempSync(join(tmpdir(), 'review-test-'))); store.write(data);
assert.deepEqual(store.read(42), data); assert.equal(store.read(43).review, undefined);
const oldBytes = readFileSync(join((store as any).root, 'workspace-42.json'), 'utf8');
assert.throws(() => store.mutate(42, { type: 'review', action: { kind: 'plan', revision: data.review!.revision, plan: { ...plan('bad', 2, null), title: '' } } }));
assert.equal(readFileSync(join((store as any).root, 'workspace-42.json'), 'utf8'), oldBytes);
const long = '公式 $x$ 与中文摘要。\n'.repeat(3000); assert.equal(splitSummary(long).join(''), long); assert(splitSummary(long).every(s => s.length <= 12000));
const body = { sourceId: 's', icourseCourseId: 'c', lectureId: 'l', title: '第一讲', summaryHash: 'abc', summary: '边界条件来自物理约束。', read: false, updated: false } as LectureBody;
const suggestion = { title: '边界条件', notes: '解释边界', question: '为何存在？', answer: '$E=mc^2$', quote: '边界条件来自物理约束' };
const parsed = parseReviewSuggestions(JSON.stringify({ items: [suggestion, { ...suggestion, quote: '虚构来源文本' }] }), { body, text: body.summary });
assert.equal(parsed.items.length, 1); assert.equal(parsed.rejected, 1); assert.equal(parsed.items[0].sources[0].lectureId, 'l');
let requests = 0, current = true;
const ai = new ReviewAI({ config: () => ({ baseUrl: 'https://example.invalid/v1', apiKey: 'fake', enabled: true, model: 'fake' }), current: () => current, body: async () => body,
  fetch: async (_url, options) => { requests++; assert(!String(options?.body).includes('fake-secret-other-account')); return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [suggestion] }) } }] })); } });
const prepared = await ai.prepare(42, 1, [body]); assert.equal(requests, 0);
assert.equal((await ai.generate(42, prepared.id, 0)).items.length, 1); assert.equal(requests, 1);
ai.cancel(42, prepared.id); await assert.rejects(() => ai.generate(42, prepared.id, 0), /结束/);
const prepared2 = await ai.prepare(42, 1, [body]); current = false; await assert.rejects(() => ai.generate(42, prepared2.id, 0)); assert.equal(requests, 1);
// A course permission error followed by an offline profile probe preserves the session.
let profiles = 0;
const client = { getProfile: async () => { if (++profiles > 1) throw Error('offline'); return { id: 42, name: '虚构用户' }; }, getCourses: async () => [{ id: 1, name: '虚构课', workflow_state: 'available', enrollments: [] }], getCourseNicknames: async () => [], getAssignmentGroups: async () => { throw new CanvasError(403, '/test', ''); }, getAssignments: async () => [], getTodo: async () => [] } as unknown as CanvasClient;
assert.equal((await buildSnapshot(client)).courses.length, 1);
const big = emptyWorkspace(42); big.review = emptyReview(); big.review.plans = [plan('big', 1, '2026-12-08')]; big.review.plans[0].items = Array.from({ length: 1000 }, (_, i) => ({ ...plan(`i${i}`, 1, null).items[0], minutes: 1 }));
const start = performance.now(); const bigPreview = previewSchedule(big, '2026-11-08', Date.parse(now)); assert.equal(bigPreview.shortages.length, 0); console.log(`1,000 review items: ${Math.round(performance.now() - start)} ms`);
console.log('Review: shared budgets, shortage, stale previews, task atomicity, locks, completion/undo, legacy data, AI reference validation and session probe passed.');
function clone<T>(value: T): T { return structuredClone(value); }

{
  const {kitPreview}=await import('../src/core/review.ts');
  const {chapter}=await import('../src/main/review-local.ts');
  const {sections,handout}=await import('../src/main/review-kit.ts');
  const {validateIpc}=await import('../src/main/ipc-security.ts');
  const original=emptyWorkspace(42);
  const start='2026-11-08';
  const run=(w:typeof original,action:ReviewAction)=>mutateWorkspace(w,{type:'review',action},uuid,now);
  const first=run(original,{kind:'plan',revision:0,plan:plan('first',1,'2026-11-10',40)});
  const reserved=run(first,{kind:'schedule',revision:1,start});
  const draft=plan('new',2,'2026-11-10',100);
  const view=kitPreview(reserved,draft,start,Date.parse(now));
  assert.deepEqual(view.slots.map(s=>s.allocations[0].minutes),[20,60]);
  assert.equal(view.shortages[0].minutes,20);
  const cmd:ReviewAction={kind:'kit',revision:2,plan:draft,start,expected:JSON.stringify(view.slots)};
  assert.throws(()=>run(reserved,{...cmd,expected:'[]'}));
  const after=run(reserved,cmd);
  assert.deepEqual(after.series[0],reserved.series[0]);
  assert.equal(after.series.length,3);
  assert.equal(run(reserved,{...cmd,expected:undefined}).series.length,1);
  assert.throws(()=>run(after,{...cmd,revision:3}));
  const sample={title:'图遍历',goal:'会应用',explanation:'逐个顶点',example:'举例',pitfall:'遗漏',question:'顺序？',answer:'顺序解答',minutes:20,evidence:1};
  const item=chapter(JSON.stringify(sample),['材料一'],'课堂');
  assert.match(item.notes,/材料一/);
  assert.throws(()=>chapter(JSON.stringify({...sample,evidence:2}),['材料一'],'课堂'));
  assert.throws(()=>chapter(JSON.stringify({...sample,example:'此处需补充'}),['材料一'],'课'));
  const markdown=handout('图论',[item]);
  assert.ok(markdown.indexOf('顺序解答')>markdown.indexOf('自测参考答案'));
  const source='正文'.repeat(15000);
  assert.equal(sections(source).join(''),source);
  assert.ok(sections(source).every(s=>s.length<=8000));
  validateIpc('review:chapter',[42,1,{source:null,text:'资料',part:0,focus:''}]);
  assert.throws(()=>validateIpc('review:chapter',[42,1,{source:null,text:'资料',part:-1,focus:''}]));
  console.log('AI kit: reservations, shortage, atomic preview, export, source checks and IPC passed');
}

{
  const {ProviderTutor,destination,resolveProvider}=await import('../src/main/review-provider.ts');
  const {draftKey}=await import('../src/main/review-kit.ts');
  const {validateIpc}=await import('../src/main/ipc-security.ts');
  const target={baseUrl:'https://example.invalid/v1',model:'demo-model'};
  const config={...target,apiKey:'synthetic-credential'};
  for(const baseUrl of ['https://example.invalid','https://example.invalid/v1/chat/completions/'])
    assert.deepEqual(destination({...target,baseUrl}),target);
  for(const baseUrl of ['http://example.invalid','https://a:b@example.invalid','https://example.invalid/?secret=1','invalid'])
    assert.throws(()=>destination({...target,baseUrl}));
  assert.throws(()=>resolveProvider({...target,baseUrl:'https://different.invalid',apiKey:''},config));
  assert.deepEqual(resolveProvider({...target,apiKey:''},config),config);
  validateIpc('review:configure',[42,config]);
  validateIpc('review:provider',[42]);
  validateIpc('review:configure',[42,null]);
  assert.throws(()=>validateIpc('review:configure',[42,target]));
  const input={part:0,source:null,text:'虚构测试',focus:'',provider:target};
  validateIpc('review:chapter',[42,1,input]);
  assert.throws(()=>validateIpc('review:chapter',[42,1,{...input,provider:{model:'x'}}]));
  const key=(t?:typeof target)=>draftKey(1,undefined,'a','b','c',t);
  assert.equal(key(config),key(target));
  assert.equal(new Set([key(),key(target),key({...target,model:'another'}),key({...target,baseUrl:'https://different.invalid'})]).size,4);
  const sample={title:'图遍历',goal:'会应用',explanation:'逐个顶点',example:'举例',pitfall:'遗漏',question:'顺序？',answer:'顺序解答',minutes:20,evidence:2};
  const reply=(content:string,finish_reason='stop')=>Response.json({choices:[{message:{content},finish_reason}]});
  const remote=new ProviderTutor(async(url,init)=>{
    assert.equal(url,target.baseUrl+'/chat/completions');
    assert.equal(init?.redirect,'error');
    assert.equal(init?.credentials,'omit');
    assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer '+config.apiKey);
    const data=JSON.parse(String(init?.body));
    assert.equal(data.model,target.model);
    assert.equal(data.stream,false);
    assert.ok(!JSON.stringify(data).includes(config.apiKey));
    assert.deepEqual(JSON.parse(data.messages[1].content),{title:'讲义',focus:'多举例',材料:[[1,'甲'],[2,'乙']]});
    return reply('```json\n'+JSON.stringify(sample)+'\n```');
  });
  const item=await remote.generate(config,'甲\n乙','讲义',undefined,'多举例');
  assert.match(item.notes,/> 乙/);
  const probe=new ProviderTutor(async()=>reply(JSON.stringify({dfs:[1,2,4,3,5],edges:[[1,2],[2,4],[4,3],[2,5]],air:4,water:3,paths:64})));
  assert.equal(await probe.probe(config),'DFS 正确 · 双缝干涉 正确 · 简单路径 未通过');
  for(const [res,reason] of [
    [new Response('sensitive',{status:401}),/^Error: 供应商返回 HTTP 401，请检查 API 密钥$/],
    [new Response('x'.repeat(1048577)),/超过/],
    [reply('invalid'),/JSON/],[reply('{}','length'),/截断/],[reply(JSON.stringify(sample)),/段落依据/],
  ] as const) await assert.rejects(new ProviderTutor(async()=>res).generate(config,'甲','讲义'),reason);
  const hang:typeof fetch=(_url,init)=>new Promise((_resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('not cancelled')),1000);
    init?.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(Error('aborted'))});
  });
  await assert.rejects(new ProviderTutor(hang,10).probe(config),/超时/);
  const cancel=new ProviderTutor(hang);
  const pending=cancel.probe(config);
  cancel.stop();
  await assert.rejects(pending,/停止/);
  console.log('Review provider: scope, destination binding, cache identity, probes, limits and cancellation passed.');
}
