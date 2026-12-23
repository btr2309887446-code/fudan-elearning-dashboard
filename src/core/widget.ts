import { assessmentType, dayKey, unifyTasks, type WorkspaceData } from './workspace.ts';
import type { Snapshot } from './types.ts';

export interface WidgetNote { id: string; title: string; date: string; read: boolean; course: string }
export function desktopData(s: Snapshot, data: WorkspaceData, now: number) {
  const today = dayKey(now);
  const days = (date: string) => Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
  const all = unifyTasks(s, data, now + 90 * 86400000);
  const finals = all.filter(t => assessmentType(t.seriesId,t.draft) && t.dueAt);
  const pending = all.filter(t => !t.completed && !t.ignored && !(assessmentType(t.seriesId,t.draft)&&t.dueAt));
  const late = pending.filter(t => t.dueAt && Date.parse(t.dueAt) < now);
  const upcoming = pending.filter(t => !t.dueAt || Date.parse(t.dueAt) >= now);
  // Keep one recent overdue item without burying today's work beneath old semesters.
  const latest = late.reverse();
  const rows = [...latest.slice(0,1), ...upcoming, ...latest.slice(1)].slice(0,3);
  const tasks = rows.map(t => {
    const date = t.dueAt ? dayKey(t.dueAt) : '';
    const time = t.dueAt ? new Date(Date.parse(t.dueAt)+28800000).toISOString().slice(11,16) : '';
    const overdue = !!date && Date.parse(t.dueAt!) < now;
    const when = !date ? '未定日期' : date === today ? '今天 ' + time : days(date) === 1 ? '明天 ' + time : date.slice(5).replace('-', '/');
    return { id:t.id, title:t.title, course:t.courseName, personal:t.source==='personal', overdue, when };
  });
  const scheduled = finals.filter(t => !t.completed && Date.parse(t.dueAt!) >= now).map(t => {
    const date = dayKey(t.dueAt!);
    const time = new Date(Date.parse(t.dueAt!)+28800000).toISOString().slice(11,16);
    const location = t.seriesId?.startsWith('fdjw-final-')?t.draft!.notes.split('\n')[0]:'';
    return {id:t.id, courseId:t.courseId, title:t.title.replace(/^期末考试 · /,''), date,
      days:days(date), time, location, task:true};
  });
  const manual = (data.review?.plans ?? []).filter(p => p.examDate && p.examDate >= today &&
    s.courses.some(c=>c.id===p.courseId) && !finals.some(t=>assessmentType(t.seriesId,t.draft)==="exam" && t.courseId===p.courseId && dayKey(t.dueAt!)===p.examDate))
    .map(p=>({id:p.id, courseId:p.courseId, title:p.title, days:days(p.examDate!), date:p.examDate!,
      time:'', location:'', task:false}));
  const exams = [...scheduled,...manual].sort((a,b)=>a.date.localeCompare(b.date) ||
    (a.time || '24:00').localeCompare(b.time || '24:00')).slice(0,2);
  return { today, tasks, exams, overdue: late.length };
}
export type WidgetData = ReturnType<typeof desktopData> & {
  owner: number; notes: WidgetNote[]; hint: string; locked: boolean;
};
