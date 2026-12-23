import { dayKey, mutateWorkspace, recordChanges, type WorkspaceData } from './workspace.ts';
import type { Snapshot } from './types.ts';

// One line per row from 教务系统 → 考试信息. Validate the entire batch before writing.
export function importFinals(snapshot: Snapshot, original: WorkspaceData, term: string, rows: string[]) {
  if (snapshot.profile.id !== original.account || !snapshot.courses.some(c=>c.termName===term))
    throw Error('账号或学期不匹配');
  let data = original;
  for (const line of rows) {
    const match = line.trim().replace(/\s+/g,' ').replace(/(\d\d:\d\d)\s*[~～–-]\s*/g,'$1~').match(/^(.+?)\s+([A-Za-z0-9]+\.\d+)\s+（([^）]+)）\s+期末\s+(\d{4}-\d\d-\d\d)\s+([01]\d:[0-5]\d|2[0-3]:[0-5]\d)(?:~([01]\d:[0-5]\d|2[0-3]:[0-5]\d))?\s+(.+?)(?:\s+请携带学生证.*)?$/);
    if (!match) throw Error('考试行格式不正确');
    const [,name,code,mode,date,start,end,place] = match;
    const dueAt = date+'T'+start+':00+08:00';
    if (!Number.isFinite(Date.parse(dueAt)) || dayKey(dueAt)!==date || (end && end<=start))
      throw Error('考试时间无效');
    const courses = snapshot.courses.filter(c=>c.termName===term && c.name.split(/\s/)[0]===code);
    if (courses.length>1) throw Error('课号不唯一');
    const id = 'fdjw-final-'+encodeURIComponent(term)+'-'+code;
    const old = data.series.find(t=>t.id===id);
    const notes = [place.replace(/--$/, '教室待公布'), date+' '+start+(end?'–'+end:'（结束时间未公布）'),
      code+' · '+mode,'请携带学生证或一卡通。','复旦教务系统 · 考试信息 https://fdjwgl.fudan.edu.cn/student/home'].join('\n');
    if (old) {
      if (old.dueAt!==dueAt || old.notes!==notes) throw Error(code+' 已有安排与导入信息不同，请核对');
      continue;
    }
    data = mutateWorkspace(data,{type:'save',draft:{
      eventType:'exam',title:'期末考试 · '+name,courseId:courses[0]?.id ?? null,notes,dueAt,
      repeat:'none',weekdays:[],endDate:null,checklist:[],reminders:[]
    }},()=>id);
  }
  return data;
}



// Existing imported tasks act as the first baseline, including rooms not yet announced.
// Never infer cancellation from missing rows (the portal hides completed exams).
export function syncFinals(s: Snapshot, original: WorkspaceData, rows: string[], at: string, uuid: () => string) {
  const term = s.terms.find(t => t.isCurrent);
  if (!term || !rows.length || rows.length > 200) throw Error('未取得当前学期的考试安排');
  const prefix = 'fdjw-final-'+encodeURIComponent(term.name)+'-';
  const fresh = importFinals(s, {...original,series:[]},term.name,rows).series;
  if (fresh.length !== rows.length) throw Error('考试列表课号重复');
  const known = original.series.filter(t=>t.id.startsWith(prefix));
  const key = '0:exam:'+prefix;
  const value = (notes:string) => notes.split('\n').slice(0,2).reverse().join('\n');
  const baselines = {...original.baselines};
  if (!baselines[key] && known.length) {
    baselines[key] = Object.fromEntries(known.map(t=>[t.id,{title:t.title,value:value(t.notes)}]));
  }
  const items = fresh.map(t=>{
    const when = Date.parse(t.dueAt!);
    if ((term.startAt && when<Date.parse(term.startAt)) || (term.endAt && when>Date.parse(term.endAt)+86400000))
      throw Error('考试日期不属于当前学期');
    return {id:t.id,title:t.title,value:value(t.notes)};
  });
  const batch = uuid();
  const data = recordChanges({...original,baselines},[{courseId:0,kind:'exam',baselineKey:prefix,status:'success',items}],batch,at,uuid);
  for (const t of fresh) {
    const old = data.series.find(x=>x.id===t.id);
    const before = baselines[key]?.[t.id]?.value;
    if (!old) {
      // A user's deleted task should not be silently recreated.
      if (!before) data.series.push({...t,createdAt:at});
    } else if (before !== value(t.notes)) {
      const firstLines = old.notes.split('\n').slice(0,2).reverse().join('\n');
      const extra = firstLines===before ? old.notes.split('\n').slice(5).join('\n') : old.notes;
      old.dueAt = t.dueAt;
      old.notes = t.notes + (extra ? '\n'+extra : '');
      old.courseId = t.courseId ?? old.courseId;
    }
    const change = data.changes.find(c=>c.batch===batch && c.objectId===t.id);
    if (change) change.courseId = t.courseId ?? 0;
  }
  return data;
}
