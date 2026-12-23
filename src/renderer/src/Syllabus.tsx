import {createContext,useContext,useEffect,useState} from 'react';
import {criterion,estimate,groupLessons,isFinal,matchLesson,portalSearch,sameTerm,type Catalogue,type Lesson,type Weight} from '../../core/syllabus';
import type {CourseSummary} from '../../core/types';
import {LineIcon} from "./Campus";
import {createPortal} from 'react-dom';
import {Modal} from './WorkspaceParts';
import './syllabus.css';

export const SyllabusContext=createContext<Catalogue|undefined>(undefined);
export function useCatalogue(account?:number){
  const [result,setResult]=useState<{account:number;data?:Catalogue;error?:string}>();
  useEffect(()=>{
    if(!account)return;
    let active=true;
    void window.elearning.course.syllabi(account).then(r=>{
      if(active)setResult(r.ok?{account,data:r.data??undefined}:{account,error:r.error.message});
    }).catch(()=>{if(active)setResult({account,error:'本机教学大纲读取失败'})});
    return ()=>{active=false};
  },[account]);
  return result?.account===account?result:undefined;
}
const label=(g:Weight)=>criterion(g).replace('作业/实验/实践','作业与实践').replace(/^(期[中末])考试$/,'$1');
const conflicting=(s:Lesson)=>s.syllabusMode!==s.listingMode&&![s.syllabusMode,s.listingMode].includes('其他');
const color=(g:Weight)=>isFinal(g)?'final':criterion(g).includes('期中')?'mid':criterion(g).includes('作业')?'work':'other';
function Weights({lesson}:{lesson:Lesson}){
  return <div className="sy-weights">
    <div>{lesson.grades.map((g,i)=><span key={i}>{label(g)} <strong>{g.percentage}%</strong></span>)}</div>
    <div className="sy-bar" aria-hidden>{lesson.grades.map((g,i)=><i key={i} data-kind={color(g)} style={{flex:g.percentage}}/>)}</div>
  </div>;
}
function Goal({lesson}:{lesson:Lesson}){
  const [goal,setGoal]=useState('85'),[marks,setMarks]=useState(()=>lesson.grades.map(()=>''));
  const result=estimate(lesson.grades,marks,goal);
  if(lesson.grades.filter(isFinal).length!==1)return <p className="sy-meta">大纲没有单独列出一项期末成绩，不推算期末分数。</p>;
  return <details className="sy-goal">
    <summary>目标总评试算</summary>
    <p className="sy-meta">各项按百分制填写。Canvas 当前分数不等于平时总评，不自动代入。仅本次试算，不保存。</p>
    <div className="sy-fields">
      <label>目标总评<input type="number" min="0" max="100" step="any" value={goal} onChange={e=>setGoal(e.target.value)}/></label>
      {lesson.grades.map((g,i)=>isFinal(g)?null:<label key={i}>{label(g)} · {g.percentage}%
        <input type="number" min="0" max="100" placeholder="0–100" step="any" value={marks[i]}
          onChange={e=>setMarks(marks.map((m,j)=>j===i?e.target.value:m))}/></label>)}
    </div>
    <output>{!result?'填完各项成绩后显示期末所需分数。':result.required>100?
      '期末满分时总评最高约 '+result.max.toFixed(2)+' 分，未达到目标。':
      '已折算 '+result.earned.toFixed(2)+' 分 · 期末至少需要 '+result.required.toFixed(1)+' 分'}</output>
  </details>;
}
function LessonDetails({lesson:s,checked}:{lesson:Lesson;checked:string}){
  const conflict=conflicting(s);
  const fields=['教学内容与进度安排','教学目标','课程简介（中文）','教学方式','教学参考资料','课程简介（英文）'];
  return <div className="sy-details">
    <div className="sy-meta">{s.code}　·　{s.credits} 学分　·　{s.teachers.join('、')}　·　{checked} 核对</div>
    <div className={conflict?'sy-warning':'sy-modes'}>大纲：{s.syllabusMode}　·　开课列表：{s.listingMode}
      {conflict&&<strong>　请核对考核方式</strong>}{s.note&&<div>{s.note}</div>}
    </div>
    <Weights lesson={s}/>
    <table><thead><tr><th>考核项目</th><th>权重</th><th>评定标准</th></tr></thead>
      <tbody>{s.grades.map((g,i)=><tr key={i}><td>{criterion(g)}</td><td>{g.percentage}%</td><td>{g.standard||'未另列细则'}</td></tr>)}</tbody>
    </table>
    <Goal lesson={s}/>
    <a href={s.url} target="_blank" rel="noreferrer">查看教务原文 ↗</a>
    {fields.map(k=>s.sections[k]&&<details key={k} open={k===fields[0]||undefined}>
      <summary>{k}</summary><div className="sy-text">{s.sections[k]}</div>
    </details>)}
    {s.books.length>0&&<details><summary>教材</summary>{s.books.map((b,i)=><p key={i}>{[b.name,b.author,b.publishingHouse].filter(Boolean).join(' · ')}</p>)}</details>}
  </div>;
}
function CatalogueDialog({data,initial,close}:{data:Catalogue;initial?:Lesson;close:()=>void}){
  const [query,setQuery]=useState(''),[selected,select]=useState(initial);
  const key=query.toLowerCase().trim();
  const groups=groupLessons(data);
  const visible=groups.filter(rows=>rows.some(s=>[s.name,s.code,...s.teachers,...Object.values(s.sections)].some(v=>v.toLowerCase().includes(key))));
  const peers=groups.find(rows=>selected&&rows.includes(selected))??[];
  return <Modal title={selected?.name??'教学大纲与评分标准'} close={close}>
    <div className="sy-dialog">
      <div className="sy-tools">
        {selected?<button onClick={()=>select(undefined)}>‹ 全部大纲</button>:
          <input type="search" data-initial-focus aria-label="检索大纲" placeholder="搜索课程、课号、教师或知识点" value={query} onChange={e=>setQuery(e.target.value)}/>}
        <span className="sy-meta">{data.term}　·　{selected?'教学大纲':groups.length+' 门课程'}</span>
      </div>
      {selected?<div key={selected.code} className="sy-scroll">
        {peers.length>1&&<label className="sy-select">核对教学班
          <select aria-label="核对教学班" value={selected.code} onChange={e=>select(peers.find(x=>x.code===e.target.value))}>
            {peers.map(p=><option key={p.code} value={p.code}>{p.code} · {p.teachers.join('、')}</option>)}
          </select>仅切换查看，不绑定选课</label>}
        <LessonDetails lesson={selected} checked={data.checked}/>
      </div>:<div key="list" className="sy-scroll">
        <div className="sy-meta sy-caption">{data.checked} 核对 · 包含未绑定 Canvas 的课程，不代表个人选课结果。 <a href={portalSearch} target="_blank" rel="noreferrer">全校开课查询 ↗</a></div>
        {visible.map(rows=>{
          const s=rows.find(p=>key&&[p.code,...p.teachers,...Object.values(p.sections)].some(v=>v.toLowerCase().includes(key)))??rows[0];
          const different=rows.some(p=>JSON.stringify(s.grades)!==JSON.stringify(p.grades));
          const conflict=rows.some(conflicting);
          return <button className="sy-row" key={s.code} onClick={()=>select(s)}>
            <span className="sy-name"><strong>{s.name}</strong><small>{rows.length===1?s.code:s.code.split('.')[0]+' · '+rows.length+' 个班'}</small></span>
            {different?<span>不同教学班分别查看</span>:<Weights lesson={s}/>}
            <span className={conflict?'sy-alert':''}>{conflict?'待核对':s.syllabusMode} ›</span>
          </button>;
        })}
        {!visible.length&&<p>没有匹配的大纲。</p>}
      </div>}
    </div>
  </Modal>;
}
export function SyllabusButton({course,term,compact=false}:{course?:CourseSummary;term?:string;compact?:boolean}){
  const data=useContext(SyllabusContext);
  const [show,setShow]=useState(false);
  if(!data||!data.sections.length||(term&&!sameTerm(term,data.term)))return null;
  const lesson=course&&matchLesson(data,course);
  if(course&&!lesson)return null;
  const count=groupLessons(data).length;
  return <>
    {lesson?<section className="sy-card">
      <div className="cc-section-heading"><h3>评分标准</h3><button className="cc-text-button" onClick={()=>setShow(true)}>大纲与试算 ›</button></div>
      <Weights lesson={lesson}/>
      <small className="sy-meta">{lesson.code} · {conflicting(lesson)?'考核方式待核对':lesson.syllabusMode} · 教务大纲</small>
    </section>:<button className={compact?'sy-shortcut':'sy-launch'} onClick={()=>setShow(true)}>
      {!compact && <LineIcon name="courses" />}{compact?'教学大纲与评分 ›':'教学大纲与评分标准 · '+count+' 门 ›'}
    </button>}
    {show&&createPortal(<CatalogueDialog data={data} initial={lesson} close={()=>setShow(false)}/>,document.querySelector('.workspace')??document.body)}
  </>;
}
