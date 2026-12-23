import { createHash } from 'node:crypto';
import type { LectureBody, LectureItem } from '../core/lectures.ts';
import type { AssignmentRow } from '../core/types.ts';
import type { ReviewItem } from '../core/review.ts';
import { splitSummary } from './review-ai.ts';

export type Provider = { baseUrl:string; model:string };
export type ProviderStatus = Provider & { hasApiKey:boolean; result?:string };
export type ProviderInput = Provider & { apiKey:string };
export type KitInput = {provider?:Provider; source:LectureItem | null; assignmentId?:number; syllabus?:string; text?:string; focus:string; part:number; redo?:boolean};
export function sections(text:string) {
  const trimmed=text.trim();
  if(!trimmed) return [];
  // Balance the last chunk instead of producing a one-line chapter.
  const size=Math.ceil(trimmed.length/Math.ceil(trimmed.length/6200));
  if(size===trimmed.length)return [trimmed];
  return splitSummary(trimmed,Math.min(7200,Math.ceil(size*1.12))).map(s=>s.trim()).filter(Boolean);
}
export function assignmentText(a:AssignmentRow){
  return [a.name,a.descriptionExcerpt].filter(Boolean).join('\n');
}
export function draftKey(course:number,body:LectureBody|undefined, title:string,text:string,focus:string,provider?:Provider){
  return createHash('sha256').update(JSON.stringify([1,course,body?.sourceId,body?.icourseCourseId,
    body?.lectureId,body?.summaryHash,title,text,focus,
    // Keep existing Qwen3 4B drafts usable, isolate every remote deployment and model.
    ...(provider ? ['chat-v1',provider.baseUrl,provider.model] : [])])).digest('hex');
}
export function handout(title:string,items:ReviewItem[]){
  const lines=['# '+title,'AI 整理 · 请对照原始材料核实推导和答案。'];
  for(const [i,item] of items.entries()){
    lines.push('## '+(i+1)+'. '+item.title+'（'+item.minutes+' 分钟）',item.notes);
    for(const source of item.sources) lines.push('**来源 · '+source.title+'**','> '+source.quote.replaceAll('\n','\n> '));
    for(const q of item.questions) lines.push('**闭卷自测**　'+q.question);
  }
  lines.push('## 自测参考答案');
  for(const item of items) if(item.questions.length) lines.push('### '+item.title,...item.questions.map(q=>q.answer));
  return lines.join('\n\n')+'\n';
}
