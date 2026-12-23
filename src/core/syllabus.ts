import type {CourseSummary} from './types.ts';

export type Weight = {criteria:string;percentage:number;standard:string};
export type Lesson = {
  code:string;name:string;credits:number;teachers:string[];url:string;
  listingMode:string;syllabusMode:string;grades:Weight[];
  sections:Record<string,string>;books:{name:string;author:string;publishingHouse:string}[];
  note?:string;
};
export type Catalogue = {term:string;checked:string;semesterId:number;sections:Lesson[]};
export const portalSearch='https://fdjwgl.fudan.edu.cn/student/for-all/lesson-search';

export function parseCatalogue(raw:string):Catalogue {
  const c=JSON.parse(raw) as Catalogue;
  const line=(s:unknown)=>typeof s==='string'&&s.length<=2000;
  if(!c||!line(c.term)||!c.term.trim()||!Number.isSafeInteger(c.semesterId)||!line(c.checked)||
    !/^\d{4}-\d{2}-\d{2}$/.test(c.checked)||!Array.isArray(c.sections)||c.sections.length>200)
    throw Error('教学大纲学期信息无效');
  const seen=new Set<string>();
  for(const s of c.sections){
    if(!s||!line(s.code)||!/^[a-zA-Z0-9_-]+\.\d+$/.test(s.code)||seen.has(s.code)||!line(s.name)||
      !Number.isFinite(s.credits)||!Array.isArray(s.teachers)||!s.teachers.every(line)||
      !line(s.url)||!/^https:\/\/fdjwgl\.fudan\.edu\.cn\/student\/for-all\/lesson-search\/teachingSyllabusInfo\/\d+$/.test(s.url)||
      !line(s.listingMode)||!line(s.syllabusMode)||(s.note!==undefined&&!line(s.note))||
      !Array.isArray(s.grades)||!s.grades.length||s.grades.some(g=>!g||!line(g.criteria)||!line(g.standard)||
        !Number.isFinite(g.percentage)||g.percentage<0||g.percentage>100)||
      Math.abs(s.grades.reduce((v,g)=>v+g.percentage,0)-100)>0.001||
      !s.sections||typeof s.sections!=='object'||Array.isArray(s.sections)||Object.values(s.sections).some(v=>typeof v!=='string')||
      !Array.isArray(s.books)||s.books.some(b=>!b||!line(b.name)||!line(b.author)||!line(b.publishingHouse)))
      throw Error('教学大纲课号、来源或评分比例异常');
    seen.add(s.code);
  }
  return c;
}
export function sameTerm(a:string,b:string){return a.replace(/\s/g,'')===b.replace(/\s/g,'')}
export function matchLesson(c:Catalogue|undefined,course:Pick<CourseSummary,'name'|'courseCode'|'termName'>){
  if(!c||!sameTerm(c.term,course.termName))return;
  const codes=new Set([course.courseCode,course.name].map(s=>s.trim().split(/\s/)[0]).filter(s=>/^[a-zA-Z0-9_-]+\.\d+$/.test(s)));
  if(codes.size!==1)return;
  return c.sections.find(s=>codes.has(s.code));
}
export function criterion(g:Weight){return g.criteria.split(/[A-Za-z]/)[0].trim()||g.criteria}
export function isFinal(g:Weight){return criterion(g)==='期末考试'}
export function groupLessons(c:Catalogue){
  const groups=new Map<string,Lesson[]>();
  for(const s of c.sections){
    const key=s.code.split('.')[0];
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(s);
  }
  return [...groups.values()].map(rows=>rows.sort((a,b)=>a.code.localeCompare(b.code)));
}
// User-supplied component marks only: a Canvas running total isn't a weighted component.
export function estimate(grades:Weight[],marks:string[],goal:string){
  const valid=(v:string)=>v!==undefined&&v.trim()!==''&&Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=100;
  const finals=grades.filter(isFinal);
  if(finals.length!==1||!finals[0].percentage)return;
  const final=finals[0];
  if(!valid(goal)||grades.some((g,i)=>g!==final&&!valid(marks[i])))return;
  const earned=grades.reduce((n,g,i)=>n+(g===final?0:g.percentage*Number(marks[i])/100),0);
  return {earned,required:Math.max(0,Math.ceil(((Number(goal)-earned)*100/final.percentage)*10-1e-8)/10),
    max:earned+final.percentage};
}
export function outline(s:Lesson) {
  const scope=s.sections['教学内容与进度安排'];
  if(!scope)return '';
  return ['教务教学大纲 · '+s.code+' '+s.name,'以下是教学计划，不等于考试范围。保留选讲标记，不推断未注明的考试要求。',scope].join('\n');
}
