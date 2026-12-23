import assert from 'node:assert/strict';
import {estimate,groupLessons,matchLesson,outline,parseCatalogue,portalSearch} from '../src/core/syllabus.ts';
import {validateIpc} from '../src/main/ipc-security.ts';
const term='2026-2027学年第一学期';
const s={code:'TEST123.01',name:'示例',teachers:[],credits:2,books:[],
  syllabusMode:'开卷',listingMode:'闭卷',url:portalSearch+'/teachingSyllabusInfo/1',
  grades:[{criteria:'作业/实验/实践Assignment',percentage:40,standard:''},{criteria:'期末考试Final Examination',percentage:60,standard:''}],
  sections:{'教学内容与进度安排':'角动量','教学目标':'学习'},note:'核对群通知'};
const parse=(sections:unknown[])=>parseCatalogue(JSON.stringify({term,semesterId:527,checked:'2026-12-22',sections}));
const c=parse([s,{...s,code:'TEST123.02'}]);
assert.equal(groupLessons(c).length,1);
const ref={name:'TEST123.01 示例',courseCode:'TEST123.01',termName:term};
assert.equal(matchLesson(c,ref)?.code,s.code);
assert.equal(matchLesson(c,{...ref,courseCode:'TEST123.02'}),undefined);
assert.equal(matchLesson(c,{...ref,termName:'2025-2026学年第一学期'}),undefined);
assert.equal(matchLesson(c,{...ref,courseCode:'TEST123',name:'示例'}),undefined);
assert.throws(()=>parse([s,s]));
assert.throws(()=>parse([{...s,url:'https://example.org/teachingSyllabusInfo/1'}]));
assert.throws(()=>parse([{...s,grades:s.grades.slice(1)}]));
assert.equal(estimate(s.grades,['90',''],'85')?.required,81.7);
assert.equal(estimate(s.grades,['',''],'85'),undefined);
assert.equal(estimate(s.grades,['101',''],'85'),undefined);
assert.equal(estimate(s.grades,['100',''],'30')?.required,0);
assert.equal(estimate(s.grades,['40',''],'98')?.max,76);
assert.equal(estimate([{...s.grades[0],percentage:100}],['90'],'85'),undefined);
assert(outline(s).includes('角动量')&&!outline(s).includes(s.note));
validateIpc('course:syllabi',[1]);
assert.throws(()=>validateIpc('course:syllabi',[1,'foo.json']));
const input={source:null,part:0,syllabus:s.code,focus:''};
validateIpc('review:chapter',[1,2,input]);
assert.throws(()=>validateIpc('review:chapter',[1,2,{...input,text:'x'}]));
console.log('Syllabi: term and section identity, source validation, weighting, review and IPC passed.');
