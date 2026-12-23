import {SyllabusContext} from './Syllabus';
import {matchLesson,outline} from '../../core/syllabus';
import { useContext, useEffect, useRef, useState } from 'react';
import type { AssignmentRow, CourseSummary } from '../../core/types';
import { beijingDay, kitPreview, type ReviewAction, type ReviewItem, type ReviewPlan } from '../../core/review';
import { assessmentType, type WorkspaceData } from '../../core/workspace';
import type { KitInput, ProviderStatus } from '../../main/review-kit';
import { Modal } from './WorkspaceParts';
import { asyncView } from './AsyncView';
const Markdown = asyncView(() => import('./LectureMarkdown'));
const api=window.elearning.review;
type Row={title:string; input:Omit<KitInput,'focus'|'part'>; selected:boolean};
type Entry={item:ReviewItem; include:boolean; name:string; input:KitInput};
const message=(e:unknown)=>e instanceof Error?e.message:String(e);

export function Chapter({item}:{item:ReviewItem}){
  const [error,setError]=useState('');
  return <article className="kit-chapter">
    <Markdown text={item.notes} onError={setError}/>
    {item.questions.map((q,i)=><section key={i}>
      <strong>闭卷自测</strong><Markdown text={q.question} onError={setError}/>
      <details><summary>查看参考答案</summary><Markdown text={q.answer} onError={setError}/></details>
    </section>)}
    {item.sources.map((s,i)=><details key={i}><summary>核对原文 · {s.title}</summary><blockquote>{s.quote}</blockquote></details>)}
    {error && <p role="alert">{error}</p>}
  </article>
}

export function Book({plan,account,close}:{plan:ReviewPlan;account:number;close():void}){
  const [index,setIndex]=useState(0), [info,setInfo]=useState('');
  const item=plan.items[index] ?? plan.items[0];
  async function download(){
    try{
      const r=await api.export(account,plan.id);
      setInfo(r.ok?(r.data?'讲义已导出':''):r.error.message);
    }catch(e){setInfo(message(e))}
  }
  return <Modal title="复习讲义" close={close}><div className="kit">
    <div className="kit-bar"><strong>{plan.title}</strong><button onClick={()=>void download()}>导出 Markdown</button></div>
    {info && <p role="status">{info}</p>}
    {item && <><select aria-label="讲义目录" value={index} onChange={e=>setIndex(Number(e.target.value))}>
      {plan.items.map((it,i)=><option key={it.id} value={i}>{i+1}. {it.title}</option>)}
    </select>
    <div className="kit-bar"><button disabled={!index} onClick={()=>setIndex(index-1)}>上一节</button>
      <span>{index+1} / {plan.items.length} · {item.minutes} 分钟</span>
      <button disabled={index>=plan.items.length-1} onClick={()=>setIndex(index+1)}>下一节</button></div>
    <Chapter key={item.id} item={item}/></>}
  </div></Modal>
}

type Props={account:number;course:CourseSummary;assignments:AssignmentRow[];data:WorkspaceData;now:number;
  plan?:ReviewPlan;saving:boolean;error:string;close():void;save(a:Extract<ReviewAction,{kind:'kit'}>):Promise<void>};

export function ReviewKit({account,course,assignments,data,now,plan,saving,error,close,save}:Props){
  const lesson=matchLesson(useContext(SyllabusContext),course);
  const [useOutline,setUseOutline]=useState(false);
  const existing=plan && !plan.items.length && !data.review?.slots.some(s=>s.planId===plan.id)?plan:undefined;
  const [id]=useState(()=>existing?.id??crypto.randomUUID());
  const [revision]=useState(data.review?.revision??0);
  const [title,setTitle]=useState(existing?.title??(course.name+' · 考前复习').slice(0,200));
  const exam=data.series.filter(s=>s.courseId===course.id && assessmentType(s.id,s)==='exam' && s.dueAt &&
    !s.exceptions.single?.deleted && !s.exceptions.single?.completed && Date.parse(s.dueAt)>=now)
    .map(s=>beijingDay(Date.parse(s.dueAt!))).sort()[0];
  const [date,setDate]=useState(existing?.examDate??plan?.examDate??exam??'');
  const [rows,setRows]=useState<Row[]>([]),[loading,setLoading]=useState(true);
  const [extra,setExtra]=useState(''),[focus,setFocus]=useState('');
  const [entries,setEntries]=useState<Entry[]>([]),[busy,setBusy]=useState(false);
  const [status,setStatus]=useState(''),[failures,setFailures]=useState<string[]>([]);
  const [warning,setWarning]=useState('');
  const [saved,setSaved]=useState<ProviderStatus>();
  const [remote,setRemote]=useState(false),[testing,setTesting]=useState(false);
  const [editing,setEditing]=useState(false),[notice,setNotice]=useState('');
  const [form,setForm]=useState({baseUrl:'',model:'',apiKey:''});
  const blocked=testing || !saved || (remote && (!saved.hasApiKey || editing));
  const provider=remote && saved?.hasApiKey ? {baseUrl:saved.baseUrl,model:saved.model} : undefined;
  function showConfig(v:ProviderStatus){
    setSaved(v);
    setForm({baseUrl:v.baseUrl,model:v.model,apiKey:''});
    setEditing(!v.hasApiKey);
  }
  async function configure(clear=false){
    if(busy||testing)return;
    setTesting(true);setNotice('');
    try {
      const r=await api.configure(account,clear?null:form);
      if(!r.ok)throw Error(r.error.message);
      if(!alive.current)return;
      showConfig(r.data);
      setNotice(clear?'已清除复习密钥':'已保存 · '+r.data.result);
    } catch(e){if(alive.current)setNotice(message(e))}
    finally{if(alive.current)setTesting(false)}
  }
  const stopped=useRef(false),alive=useRef(true);
  useEffect(()=>{
    alive.current=true;
    let cancelled=false;
    void api.provider(account).then(r=>{
      if(cancelled)return;
      if(!r.ok)throw Error(r.error.message);
      showConfig(r.data);
      setRemote(!!r.data.baseUrl);
    }).catch(e=>{
      if(!cancelled){showConfig({baseUrl:'',model:'',hasApiKey:false});setNotice(message(e))}
    });
    void (async()=>{
      const all:Row[]=[];
      try{
        let offset=0;
        while(!cancelled){
          const r=await window.elearning.lectures.list(account,course.id,'',offset);
          if(!r.ok) throw Error(r.error.message);
          for(const source of r.data.items) if(source.hasSummary)
            all.push({title:source.title,input:{source},selected:true});
          offset+=r.data.items.length;
          if(offset>=r.data.total || !r.data.items.length)break;
        }
      }catch(e){if(!cancelled)setWarning('课堂笔记暂不可用，可用作业或粘贴材料。'+message(e))}
      if(cancelled)return;
      all.sort((a,b)=>a.input.source!.date.localeCompare(b.input.source!.date));
      const noNotes=!all.length;
      for(const a of assignments) if(a.courseId===course.id && a.descriptionExcerpt?.trim())
        all.push({title:'作业 · '+a.name,input:{source:null,assignmentId:a.id},selected:noNotes});
      setRows(all);setLoading(false);
    })();
    return ()=>{cancelled=true;alive.current=false;stopped.current=true;void api.stopTutor(account)};
  },[]);
  const selected=rows.filter(r=>r.selected);
  if(lesson&&useOutline)selected.push({title:'教学大纲 · '+lesson.code,input:{source:null,syllabus:lesson.code},selected:true});
  if(extra.trim()) selected.push({title:'补充材料',input:{source:null,text:extra.trim()},selected:true});
  const items=entries.filter(e=>e.include).map(e=>e.item);
  const draft={id,title,courseId:course.id,examDate:date||null,items};
  const start=beijingDay(now);
  let preview:ReturnType<typeof kitPreview>|undefined,invalid='';
  if(items.length)try{preview=kitPreview(data,draft,start,now)}catch(e){invalid=message(e)}
  if(revision!==(data.review?.revision??0))invalid='计划已经变化，请重新打开 AI 复习，已生成的章节可复用。';
  async function run(){
    if(busy||blocked)return;
    stopped.current=false; setBusy(true);setEntries([]);setFailures([]);
    const seen=new Set<string>();
    let cached=0;
    try{
      for(const [i,row] of selected.entries()){
        let total=1;
        for(let part=0;part<total;part++){
          if(stopped.current)return;
          setStatus('正在整理 '+(i+1)+' / '+selected.length+'　'+row.title+(part?' · 第 '+(part+1)+' 段':''));
          const input={...row.input,part,focus,provider};
          try{
            const r=await api.chapter(account,course.id,input);
            if(stopped.current)return;
            if(!r.ok) throw Error(r.error.message);
            total=r.data.total;
            const {item}=r.data;
            if(seen.has(item.id))continue;
            seen.add(item.id);
            if(r.data.cached)cached++;
            setEntries(old=>[...old,{item,include:true,name:row.title,input}]);
          }catch(e){
            if(stopped.current)return;
            setFailures(v=>[...v,row.title+' · 第 '+(part+1)+' 段：'+message(e)]);
            if(remote || /未找到|未能启动|账号已切换|模型请求失败/.test(message(e)))return;
          }
        }
      }
    }finally{
      await api.stopTutor(account).catch(()=>{});
      if(alive.current){setStatus(stopped.current?'已停止，保留已生成章节。':'已结束 · 复用 '+cached+' 节缓存'); setBusy(false)}
    }
  }
  const commit=(tasks:boolean)=>save({kind:'kit',revision,plan:draft,start,
    expected:tasks?JSON.stringify(preview?.slots):undefined});
  const edit=(i:number,patch:Partial<Entry>)=>setEntries(old=>old.map((v,j)=>i===j?{...v,...patch}:v));
  async function rewrite(i:number){
    if(busy||blocked)return;
    stopped.current=false;
    setBusy(true);setStatus('正在重写第 '+(i+1)+' 节…');
    try{
      const input={...entries[i].input,focus,redo:true,provider};
      const r=await api.chapter(account,course.id,input);
      if(!r.ok)throw Error(r.error.message);
      if(!stopped.current){edit(i,{item:r.data.item,input});setStatus('第 '+(i+1)+' 节已重写')}
    }catch(e){if(alive.current)setStatus('保留原章节。'+message(e))}
    finally{await api.stopTutor(account).catch(()=>{});if(alive.current)setBusy(false)}
  }
  return <Modal title="AI 复习方案与讲义" close={close} saving={saving}><div className="kit">
    <div className="kit-banner"><strong>{course.displayName}</strong>
      <p>按课次整理重点、例题和自测。逐节缓存，停止后可继续。请对照原文核实推导和答案。</p></div>
    <section className="kit-engine">
      <div className="kit-bar"><strong>生成模型</strong>
        <div className="kit-switch" role="group" aria-label="生成模型">
          <button aria-pressed={remote} disabled={!saved||busy||testing} onClick={()=>setRemote(true)}>供应商模型</button>
          <button aria-pressed={!remote} disabled={!saved||busy||testing} onClick={()=>{setRemote(false);if(saved)showConfig(saved);setNotice('')}}>本机 Qwen3 4B</button>
        </div>
      </div>
      {remote && saved ? <>
        {editing ? <>
          <div className="kit-fields">
            <label>接口地址<input type="url" disabled={testing} value={form.baseUrl} maxLength={2048} placeholder="https://example.com/v1"
              onChange={e=>{setForm({...form,baseUrl:e.target.value,apiKey:''});setNotice('')}}/></label>
            <label>模型 ID<input disabled={testing} value={form.model} maxLength={256} placeholder="供应商模型名"
              onChange={e=>{setForm({...form,model:e.target.value});setNotice('')}}/></label>
          </div>
          <label>API 密钥<input type="password" autoComplete="off" spellCheck={false} maxLength={8192} disabled={testing}
            placeholder={saved.hasApiKey && form.baseUrl===saved.baseUrl?'留空沿用该地址已保存的密钥':'仅加密保存在本机'} value={form.apiKey}
            onChange={e=>{setForm({...form,apiKey:e.target.value});setNotice('')}}/></label>
          <div className="kit-bar">
            {testing?<button onClick={()=>void api.stopTutor(account)}>停止测试</button>:
              <button disabled={!form.baseUrl.trim()||!form.model.trim()||(!form.apiKey.trim()&&(!saved.hasApiKey||saved.baseUrl!==form.baseUrl))}
                onClick={()=>void configure()}>测试并保存</button>}
            {saved.hasApiKey && !testing && <><button onClick={()=>{showConfig(saved);setNotice('')}}>取消修改</button>
              <button onClick={()=>void configure(true)}>清除复习密钥</button></>}
            <small>用 3 道示例题发起一次请求，可能计费，不传课程资料。</small>
          </div>
        </> : <div className="kit-bar"><strong>{saved.model}</strong>
          <button disabled={busy||testing} onClick={()=>{setEditing(true);setNotice('')}}>修改供应商</button></div>}
        {!editing && <small>生成或重写时，将所选材料、标题和复习要求发送到 {saved.baseUrl}。按节请求，可能计费。</small>}
      </> : <small>使用本机 Ollama，材料不发给供应商。结束后释放显存。</small>}
      {notice && <span role="status">{notice}</span>}
    </section>
    <div className="kit-fields">
      <label>计划名称<input value={title} maxLength={200} onChange={e=>setTitle(e.target.value)}/></label>
      <label>考试日期{exam===date?' · 考试日程':''}<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    </div>
    {lesson&&outline(lesson)&&<div className="kit-outline">
      <label className="rv-check"><input type="checkbox" disabled={busy} checked={useOutline} onChange={e=>setUseOutline(e.target.checked)}/>加入教务教学进度 · {lesson.code}</label>
      <details><summary>预览教学进度（不代表考试范围）</summary><p className="sy-text">{lesson.sections['教学内容与进度安排']}</p></details>
      {remote&&useOutline&&<small>点击生成后，所选教学进度会发送给当前供应商。</small>}
    </div>}
    <details open={!loading&&!rows.length&&!entries.length || undefined}>
      <summary>{loading?'读取材料中…':'复习材料 · 已选 '+selected.length+' 份，调整范围或粘贴内容'}</summary>
      <div className="kit-bar">{[lesson?'全选下列材料':'全部','仅课堂','清空'].map((label,i)=><button key={label} disabled={busy}
        onClick={()=>{if(i!==0)setUseOutline(false);setRows(rows.map(r=>({...r,selected:i===0||i===1&&!!r.input.source})))}}>{label}</button>)}</div>
      <div className="kit-materials">{rows.map((row,i)=><label className="rv-check" key={i}>
        <input type="checkbox" checked={row.selected} disabled={busy}
          onChange={()=>setRows(rows.map((v,j)=>i===j?{...v,selected:!v.selected}:v))}/>{row.title}
      </label>)}</div>
      <textarea aria-label="补充材料" disabled={busy} rows={4} maxLength={60000} placeholder="粘贴老师划的范围、作业或自己的笔记" value={extra} onChange={e=>setExtra(e.target.value)}/>
    </details>
    {warning && <p>{warning}</p>}
    <label>复习要求（可选）<input disabled={busy} value={focus} maxLength={300} placeholder="例如：我对递归不熟，多给手算过程" onChange={e=>setFocus(e.target.value)}/></label>
    <div className="kit-bar">
      {busy?<button onClick={()=>{stopped.current=true;void api.stopTutor(account)}}>停止生成</button>:
      <button className="primary" disabled={blocked||saving||loading||!selected.length} onClick={()=>void run()}>{remote?(entries.length?'发送并补齐讲义':'发送所选材料并生成'):(entries.length?'重新整理并补齐':'生成方案与讲义')}</button>}
      <span role="status">{status}</span>
    </div>
    {failures.map((f,i)=><p key={i} role="alert">{f}</p>)}
    {entries.length>0 && <>
      <h3>复习讲义 · {items.length} 节，约 {items.reduce((n,it)=>n+it.minutes,0)} 分钟</h3>
      {entries.map(({item,include,name},i)=><div className="kit-row" key={item.id}>
        <input aria-label={'保留 '+item.title} type="checkbox" checked={include} onChange={()=>edit(i,{include:!include})}/>
        <details><summary>{item.title} · {item.minutes} 分钟</summary>
          <div className="kit-bar"><small>{name} · {entries[i].input.provider?.model ?? '本机 Qwen3 4B'}</small>
            <button disabled={blocked||busy||saving} onClick={()=>void rewrite(i)}>{remote?'发送本节并重写':'重写本节'}</button>
          </div><Chapter item={item}/>
        </details>
      </div>)}
      {preview && <><h3>每日安排 · {preview.slots.length} 天</h3>
        <p>按现有每日预算排到考前一天，保留已安排的任务。可在「跨课程排期」调整预算。</p>
        {preview.slots.map(s=><div className="kit-day" key={s.date}><strong>{s.date.slice(5)}</strong>
          <span>{s.allocations.map(a=>items.find(it=>it.id===a.itemId)?.title+' '+a.minutes+' 分钟').join('、')}</span></div>)}
        {preview.shortages.map(s=><p role="alert" key={s.planId}>{s.reason}，还有 {s.minutes} 分钟未排入日程。</p>)}
      </>}
      {failures.length>0 && <p>部分材料未生成，保存仅包含已勾选章节。</p>}
      <footer><button disabled={!items.length||busy||saving||!!invalid} onClick={()=>void commit(false)}>只保存计划和讲义</button>
        <button className="primary" disabled={!preview?.slots.length||busy||saving||!!invalid} onClick={()=>void commit(true)}>保存并加入每日任务</button></footer>
    </>}
    {(invalid||error)&&<p role="alert">{invalid||error}</p>}
  </div></Modal>
}
