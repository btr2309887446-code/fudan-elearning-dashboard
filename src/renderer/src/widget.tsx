import { useEffect, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { WidgetData } from '../../core/widget';
import './widget.css';

declare global {
  interface Window { desktop: {
    listen(cb:(data:WidgetData|null)=>void):void;
    act(owner:number,action:string,id:string):Promise<boolean>;
  } }
}
function Icon({kind}:{kind:'task'|'exam'|'note'}) {
  return <svg viewBox="0 0 24 24" width="17" height="17" stroke="currentColor" fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {kind==='exam'?<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4M8 14h2m4 0h2m-8 3h2"/></>:
      kind==='task'?<><path d="M7 5H6q-2 0-2 2v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-1M8 14l3 3 5-6"/><rect x="8" y="3" width="8" height="5" rx="2"/></>:
      <path d="M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h6"/>}
  </svg>
}
function Panel({data:d}:{data:WidgetData}){
  const [busy,setBusy]=useState(''),[undo,setUndo]=useState(''),[failed,setFailed]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{if(!undo)return;const timer=setTimeout(()=>setUndo(''),6000);return()=>clearTimeout(timer);},[undo]);
  async function act(action:string,id=''){
    if(lock.current)return;
    lock.current=true;setBusy(id);setFailed(false);
    try{
      if(!await window.desktop.act(d.owner,action,id))throw Error();
      if(action==='done')setUndo(id);
      if(action==='undo')setUndo('');
    }catch{setFailed(true);setUndo('');}
    finally{setBusy('');lock.current=false;}
  }
  const date=new Date(d.today+'T12:00:00+08:00').toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'short',timeZone:'Asia/Shanghai'}).replace('周',' 周');
  return <main>
    <header className={d.locked?'':'drag'}>
      <button className="brand" title="打开学习看板" onClick={()=>act('home')}><img alt="" src={new URL('./assets/brand-mark.png',import.meta.url).href}/>复旦 eLearning</button>
      <span>{date}</span>
      <button title="组件选项" onClick={()=>act('menu')}>•••</button>
    </header>
    <section>
      <h2><i><Icon kind="task"/></i><button onClick={()=>act('tasks')}>近期待办</button>
        {d.overdue>0&&<small>{d.overdue} 项逾期</small>}
        <button className="plus" title="新建个人任务" onClick={()=>act('new')}>＋</button>
      </h2>
      {d.tasks.map(t=><div key={t.id} className="row">
        {t.personal?<button className="circle" disabled={!!busy} title={'完成：'+t.title} onClick={()=>act('done',t.id)}>{busy===t.id?'…':''}</button>:
          <span className="school" title="学校作业，请前往 eLearning 提交"><Icon kind="task"/></span>}
        <button className="entry" title={t.course+' · '+t.title} onClick={()=>act('task',t.id)}><b>{t.title}</b><time className={t.overdue?'late':''}>{t.when}</time></button>
      </div>)}
      {!d.tasks.length&&<button className="empty" onClick={()=>act('new')}>暂无待办 · 添加个人任务</button>}
    </section>
    <div className="exams">
      {d.exams.map(e=><button className="exam" key={e.id} title={[e.title,e.date,e.time,e.location].filter(Boolean).join(' · ')} onClick={()=>act('exam',e.id)}>
        <i><Icon kind="exam"/></i><span>{e.time ? e.date.slice(5).replace('-','/')+' '+e.time : '考试倒计时'}<b>{e.title}</b></span>
        <strong>{e.days===0?'今天':e.days}{e.days!==0&&<em>天</em>}</strong>
        {e.location && <small>{e.location.split(' ').at(-1)}</small>}
      </button>)}
      {d.exams.length<2&&<button className="exam empty" onClick={()=>act('courses')}><Icon kind="exam"/>在课程复习计划中<br/>设置考试日期</button>}
    </div>
    <section>
      <h2><i><Icon kind="note"/></i><button onClick={()=>act('courses')}>最新课堂笔记</button></h2>
      {d.notes.map(n=><div key={n.id} className="row"><span className="school"><Icon kind="note"/></span>
        <button className="entry" onClick={()=>act('note',n.id)} title={n.course+' · '+n.title}><b>{n.title}</b>{!n.read&&<u title="未读"/>}<time>{n.date.slice(5,10).replace('-','/')}</time></button></div>)}
      {!d.notes.length&&<button className="empty" onClick={()=>act('settings')}>{d.hint}</button>}
    </section>
    {(undo||failed)&&<aside role="status">{failed?'操作未完成，请重试':<>已完成任务<button onClick={()=>act('undo',undo)}>撤销</button></>}
      <button title="关闭提示" onClick={()=>{setUndo('');setFailed(false);}}>×</button></aside>}
  </main>
}
const root=createRoot(document.getElementById('root')!);
window.desktop.listen(data=>root.render(data?<Panel key={data.owner} data={data}/>:null));
