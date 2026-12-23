import {useState} from "react";
import {dayKey,type TaskView} from "../../core/workspace";

const strokes={
  chart:"M4 3v17h17M9 15v-4m5 4V5m5 10V8",
  account:"M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0",
  download:"M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  today:"M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z",
  tasks:"M19 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h9M7.5 11l4 4L21 5",
  changes:"M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3 2",
  courses:"M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  settings:"M3 7h4m5 0h9M3 17h10m5 0h3M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm6 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z",
  notes:"M13 4H5a2 2 0 0 0-2 2v13q0 2 2 2h13q2 0 2-2v-8M8 16l4-1 10-10-3-3L9 12Z",
  exam:"M6 3v4m12-4v4M3 10h18M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM8 15h2m4 0h2",
  refresh:"M3 4v6h6M3 10a9 9 0 1 1 1 7",
};
export function LineIcon({name}:{name:keyof typeof strokes}){
  return <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={strokes[name]}/></svg>;
}

function Skyline(){
  return <svg aria-hidden className="campus-sky" viewBox="0 0 510 180" preserveAspectRatio="xMaxYMax meet">
    <defs>
      <linearGradient id="haze" x2="0" y2="1"><stop stopColor="#88b9ed"/><stop offset="1" stopColor="#e8f4ff"/></linearGradient>
      <pattern id="windows" width="6" height="5.4" patternUnits="userSpaceOnUse">
        <rect x=".6" y=".6" width="4.7" height="3.2" fill="#4285c1"/>
      </pattern>
      <g id="tower">
        <path fill="#8bb8e0" d="M0 12 46 6l16 8v125H0Z"/>
        <path fill="#518cc6" d="m46 6 16 8v125H46Z"/>
        <path fill="#cee5f9" d="M0 10 46 4v130H0Z"/>
        <path fill="url(#windows)" d="M4 22 42 18v108H4Z"/>
        <path fill="#629dd5" d="M0 10 46 4v9L0 19Z"/>
        <path stroke="#dfedfb" strokeWidth="2.2" d="M4 12v116M42 6v122M10 18v110M36 16v112"/>
        <path stroke="#9ec5e8" strokeWidth="1.5" d="M51 12v120m5-117v117m5-114v114"/>
        <path fill="#acd0ee" d="M7 10V5l31-4v6Z"/>
      </g>
      <g id="tree">
        <path d="M-1 3h2v31h-2z" fill="#5089ae"/>
        <path d="M0 19c-15 2-21-10-15-17-4-9 3-15 7-16 3-12 16-11 19 1 7 1 9 10 6 17 4 11-6 17-17 15Z"/>
        <path fill="#fff" opacity=".2" d="M-15 2q-5-10 7-16 3-12 14-6Q-5-18-4 0q-8-4-11 2"/>
      </g>
    </defs>
    <circle cx="372" cy="70" r="56" fill="#fff" opacity=".53"/>
    <path fill="white" opacity=".65" d="M102 99q12-9 25-7 10-19 29-15 11-20 34-16 17 3 22 21 19-6 31 6 25 0 38 11ZM379 64q18-11 33-8 17-33 48-12 16-7 29 10l21 3v7Z"/>
    <path fill="url(#haze)" opacity=".57" d="M60 168v-20h41v-22h13v-17h20v30h16v-6h15v-31h20v-8h11v10h12v20h12v-8h47v-18h85v5h33V89h12V73h21v39h8V98h29v14h15V85h21v-7h21v100Z"/>
    <g opacity=".93">
      <path fill="#609bd1" d="M284 63h53v8h-53Zm0 13h53v8h-53Zm0 13h53v11h-53Z"/>
      <path stroke="#a0c5e6" strokeWidth="1.8" d="M285 65h55m-55 13h55m-55 13h55"/>
      <use href="#tower" transform="translate(232 23)"/>
      <use href="#tower" transform="translate(385 23) scale(-1 1)"/>
      <path fill="#aacdec" d="M178 131l52-20h52v51H178Zm261 0-52-20h-52v51h104Z"/>
      <path fill="#669ecf" d="m178 133 51-17v41h-51ZM439 133l-51-17v41h51Z"/>
      <path fill="url(#windows)" d="M235 117h42v40h-42Zm105 0h42v40h-42Z"/>
      <path stroke="#edf6ff" strokeWidth="3" d="M244 113v47m10-47v47m10-47v47m87-47v47m10-47v47m10-47v47"/>
    </g>
    <path fill="#a5ccec" d="M20 180q90-40 195-23 57 12 93-9 64 10 202 5v27Z"/>
    {[0,1].map(layer=><g key={layer} opacity={layer?.91:.68}>
      {Array.from({length:23},(_,i)=>{
        const x=72+i*21+layer*7;
        const scale=(.43+((i*7+layer*3)%11)/18)*(i<5?.32+i*.13:1);
        return <use key={i} href="#tree" fill={layer?['#5d99cf','#74afe0','#508dc5'][i%3]:'#8bbbe3'}
          transform={'translate('+x+' '+(161+layer*13-scale*27)+') scale('+scale+')'}/>;
      })}
    </g>)}
    <path fill="#568fc9" opacity=".77" d="M48 180q157-20 244-5 161-24 218-13v18Z"/>
    <path fill="#daeafb" d="m294 180 14-27 19 27Z"/>
    <path stroke="#548fd6" strokeDasharray="4 5" strokeLinecap="round" fill="none" d="M0 92Q79 110 115 61C151 12 80 42 115 56Q140 66 167 43"/>
    <path fill="#3278cb" d="m157 37 46-15-19 31-8-11-7 7 1-9Z"/>
    <path fill="#aed5fe" d="m170 40 33-18-27 20-7 7Z"/>
  </svg>;
}

export function CampusHeader({now,today,week}:{now:number;today:TaskView[];week:TaskView[]}){
  const date=new Date(now);
  const zone={timeZone:'Asia/Shanghai'} as const;
  const next=[...today,...week].map(t=>Date.parse(t.dueAt!)).filter(t=>t>now).sort((a,b)=>a-b)[0];
  const upcoming=next&&new Date(next).toLocaleString('zh-CN',{...zone,hour:'2-digit',minute:'2-digit',
    ...(dayKey(next)!==dayKey(now)?{month:'long',day:'numeric'}:{})});
  return <div className="campus-header">
    <Skyline/>
    <div className="campus-caption">
      <time>{date.toLocaleDateString('zh-CN',{...zone,month:'long',day:'numeric'})}　{date.toLocaleDateString('zh-CN',{...zone,weekday:'long'})}</time>
      <h2>{today.length?'今天有 '+today.length+' 项任务到期':'今天没有到期任务'}</h2>
      <div>{upcoming?'下一项截止时间：'+upcoming:today.length?'今日截止时间已过，请核对提交状态。':'未来七天也没有到期任务'}</div>
    </div>
  </div>;
}

export function WeekAhead({tasks,now,open}:{tasks:TaskView[];now:number;open:(id:string)=>void}){
  const [picked,select]=useState('');
  const days=Array.from({length:7},(_,i)=>{
    const key=dayKey(now+(i+1)*86400000);
    const rows=tasks.filter(t=>t.dueAt&&dayKey(t.dueAt)===key);
    return {key,rows,label:'日一二三四五六'[new Date(key).getUTCDay()]};
  });
  const high=Math.max(3,...days.map(d=>d.rows.length));
  const selected=days.find(d=>d.key===picked);
  return <section className="week-ahead">
    <h3>未来七天 <span>{tasks.length} 项</span></h3>
    <div className="week-bars">
      {days.map(d=><button key={d.key} aria-pressed={d.key===picked} title={d.key+' · '+d.rows.length+' 项到期'}
        aria-label={d.key+'，'+d.rows.length+' 项到期'} onClick={()=>select(d.key===picked?'':d.key)}>
        <span>{d.label}</span>
        <div><b style={{height:Math.max(3,44*d.rows.length/high)}}/>{d.rows.length||''}</div>
        <time>{Number(d.key.slice(-2))}</time>
      </button>)}
    </div>
    {selected&&<div className="week-agenda">{selected.rows.length?selected.rows.map(t=>
      <button key={t.id} onClick={()=>open(t.id)}>{t.title}</button>):<p>当天没有到期任务</p>}</div>}
  </section>;
}
