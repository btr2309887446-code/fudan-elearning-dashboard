import {assessmentType,dayKey,type TaskView,type WorkspaceData} from "../../core/workspace";
import "./study.css";
import {SyllabusButton} from "./Syllabus";
import {LineIcon,WeekAhead} from "./Campus";

export function StudyRail({tasks,upcoming,data,now,open,read,review,go}:{tasks:TaskView[];upcoming:TaskView[];data:WorkspaceData|null;now:number;open:(id:string)=>void;read:(id:number)=>void;review:(id:number,planId:string)=>void;go:(p:"courses")=>void}){
 const exam=tasks.filter(t=>assessmentType(t.seriesId,t.draft)&&!t.ignored&&!t.completed&&t.dueAt&&Date.parse(t.dueAt)>now).sort((a,b)=>Date.parse(a.dueAt!)-Date.parse(b.dueAt!))[0];
 const notes=data?.changes.filter(c=>c.kind==="lecture").slice(0,2)??[];
 const plans=data?.review?.plans.slice(0,2)??[];
 return <aside className="study-rail">
 <SyllabusButton compact/>
 <WeekAhead tasks={upcoming} now={now} open={open}/>
 <div className="study-desk">
 <section><small><LineIcon name="exam"/>考试倒计时</small>{exam?<button onClick={()=>open(exam.id)}><b>{(Date.parse(dayKey(exam.dueAt!))-Date.parse(dayKey(now)))/86400000}</b> 天<p>{exam.title} · {dayKey(exam.dueAt!)} {new Date(exam.dueAt!).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Shanghai"})}</p></button>:<p>暂无即将到来的考试</p>}</section>
 <section><small><LineIcon name="notes"/>课堂笔记</small>{notes.map(n=><button key={n.id} onClick={()=>read(n.courseId)}>{n.title}</button>)}{!notes.length&&<button onClick={()=>go("courses")}>按课程阅读 ›</button>}</section>
 <section><small><LineIcon name="tasks"/>复习计划</small>{plans.map(p=><button key={p.id} onClick={()=>review(p.courseId,p.id)}>{p.title}<p>{p.items.length} 个知识点</p></button>)}{!plans.length&&<button onClick={()=>go("courses")}>从课程创建计划 ›</button>}</section>
 </div>
 </aside>
}
