import {SyllabusButton,SyllabusContext} from './Syllabus';
import {matchLesson} from '../../core/syllabus';
import { useContext, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { asyncView } from "./AsyncView";
const LectureMarkdown = asyncView(() => import("./LectureMarkdown"));
import type { CourseSummary } from "../../core/types";
import type { TaskDraft, TaskView } from "../../core/workspace";
import { lectureKey, type CourseIntroduction, type LectureBody, type LectureConnection, type LectureItem, type LectureRef } from "../../core/lectures";
import "./course-content.css";

const dateLabel = (date?: string) => {
  if (!date) return "日期未提供";
  const value = new Date(date);
  return Number.isFinite(value.getTime()) ? value.toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai", month: "long", day: "numeric", year: "numeric" }) : date;
};
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

function useConnection(account: number) {
  const [state, setState] = useState<LectureConnection | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const revisionRef = useRef(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    setState(null); setError("");
    return window.elearning.lectures.onUpdated(reload);
  }, [account, reload]);
  useEffect(() => {
    let alive = true;
    const id = ++revisionRef.current;
    void window.elearning.lectures.state(account).then(result => {
      if (!alive || id !== revisionRef.current) return;
      if (result.ok) { setState(result.data); setError(""); } else setError(result.error.message);
    }).catch(error => { if (alive) setError(messageOf(error)); });
    return () => { alive = false; };
  }, [account, revision]);
  return { state, setState, error, reload, revision };
}

function ContentMessage({ children, retry, tone = "normal" }: { children: ReactNode; retry?: () => void; tone?: "normal" | "error" }) {
  return <div className={`cc-message ${tone === "error" ? "cc-error" : ""}`} role={tone === "error" ? "alert" : "status"}>
    <span>{children}</span>{retry && <button onClick={retry}>重试</button>}
  </div>;
}

export function CourseOverview({ account, course, tasks, onOpenTask, onRead }: {
  account: number; course: CourseSummary; tasks: TaskView[]; onOpenTask: (id: string) => void;
  onRead: (ref?: LectureRef) => void;
}) {
  const { state, error: connectionError, revision, reload } = useConnection(account);
  const lesson=matchLesson(useContext(SyllabusContext),course);
  const [intro, setIntro] = useState<CourseIntroduction | null>(null);
  const [introError, setIntroError] = useState("");
  const [introBusy, setIntroBusy] = useState(false);
  const [introRevision, setIntroRevision] = useState(0);
  const [items, setItems] = useState<LectureItem[]>([]);
  const [count, setCount] = useState(0);
  const [listError, setListError] = useState("");
  useEffect(() => { setIntro(null); setItems([]); setCount(0); }, [account, course.id]);
  useEffect(() => {
    let alive = true; setIntroBusy(true); setIntroError("");
    void window.elearning.course.introduction(account, course.id, introRevision > 0).then(result => {
      if (!alive) return;
      if (result.ok) setIntro(result.data); else setIntroError(result.error.message);
    }).catch(error => { if (alive) setIntroError(messageOf(error)); }).finally(() => { if (alive) setIntroBusy(false); });
    return () => { alive = false; };
  }, [account, course.id, introRevision]);
  useEffect(() => {
    let alive = true; setListError("");
    if (!state?.configured || state.locked) { setItems([]); setCount(0); return; }
    void window.elearning.lectures.list(account, course.id, "", 0).then(result => {
      if (!alive) return;
      if (result.ok) { setItems(result.data.items.slice(0, 3)); setCount(result.data.total); }
      else setListError(result.error.message);
    }).catch(error => { if (alive) setListError(messageOf(error)); });
    return () => { alive = false; };
  }, [account, course.id, state?.sourceId, state?.configured, state?.locked, revision]);
  const pending = useMemo(() => tasks.filter(task => task.courseId === course.id && !task.completed && !task.ignored)
    .sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity)).slice(0, 5), [tasks, course.id]);
  const linkedCourses = state?.courses.filter(item => state.bindings.some(binding => binding.icourseCourseId === item.id && binding.canvasCourseId === course.id)) ?? [];
  const teachers = intro?.teachers.length ? intro.teachers.join("、") : lesson?.teachers.length?lesson.teachers.join("、"): [...new Set(linkedCourses.map(item => item.teacher).filter(Boolean))].join("、");
  return <div className="cc-overview" data-testid="course-overview">
    <SyllabusButton key={course.id} course={course}/>
    <section className="cc-intro">
      <h3>课程简介</h3>
      <div className="cc-course-meta"><span>{course.termName}</span>{teachers && <span>教师：{teachers}{!intro?.teachers.length && <small>{lesson?.teachers.length?"（教务）":"（本机）"}</small>}</span>}</div>
      {introBusy && !intro && <p className="cc-muted" role="status">正在读取课程简介…</p>}
      {intro?.description ? <p className="cc-description">{intro.description}</p> : lesson?.sections["课程简介（中文）"]?<p className="cc-description">{lesson.sections["课程简介（中文）"]}</p>: !introBusy && <p className="cc-muted">学校暂未提供课程简介，可继续查看作业和课堂笔记。</p>}
      {intro?.cached && <small className="cc-muted">显示上次保存的课程简介</small>}
      {(introError || intro?.warning) && <ContentMessage tone="error" retry={() => setIntroRevision(value => value + 1)}>{introError || intro?.warning}</ContentMessage>}
    </section>
    <section><div className="cc-section-heading"><h3>近期待办</h3><span className="cc-muted">本课程</span></div>
      {pending.length ? <ul className="cc-simple-list">{pending.map(task => <li key={task.id}><button onClick={() => onOpenTask(task.id)}><span>{task.title}</span><small>{task.dueAt ? dateLabel(task.dueAt) : "未设日期"}</small></button></li>)}</ul> : <p className="cc-muted">这门课暂时没有待办。</p>}
    </section>
    <section><div className="cc-section-heading"><h3>最近课堂笔记</h3>{count > 0 && <button className="cc-text-button" onClick={() => onRead()}>查看全部 {count} 次课</button>}</div>
      {connectionError && <ContentMessage tone="error" retry={reload}>{connectionError}</ContentMessage>}
      {listError && state?.configured && <ContentMessage tone="error" retry={reload}>{listError}</ContentMessage>}
      {!!items.length && <ul className="cc-simple-list">{items.map(item => <li key={lectureKey(item)}><button onClick={() => onRead(item)}><span>{item.title}<LectureBadge item={item} /></span><small>{dateLabel(item.date)}</small></button></li>)}</ul>}
      {!items.length && state?.configured && !listError && <button onClick={() => onRead()}>添加本机笔记</button>}
    </section>
  </div>;
}

function LectureBadge({ item }: { item: LectureItem }) {
  return <small className={`cc-badge ${item.updated || !item.read ? "cc-badge-new" : ""}`}>{item.updated ? "笔记更新" : item.read ? "已读" : "未读"}</small>;
}

type ReadingTab = "summary" | "transcript" | "ppt";
type ReadingMemory = { query: string; offset: number; ref?: LectureRef; tab: ReadingTab; scroll: Record<string, number>; listScroll: number };
const readingMemory = new Map<string, ReadingMemory>();
function memoryFor(key: string): ReadingMemory {
  if (!readingMemory.has(key)) {
    if (readingMemory.size >= 20) readingMemory.delete(readingMemory.keys().next().value!);
    readingMemory.set(key, { query: "", offset: 0, tab: "summary", scroll: {}, listScroll: 0 });
  }
  return readingMemory.get(key)!;
}

function headingEntries(content: string) {
  let fenced = false;
  return content.split("\n").flatMap((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return []; }
    const match = !fenced && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    return match ? [{ id: `cc-heading-${index + 1}`, title: match[2].replace(/[*_`]/g, ""), level: match[1].length }] : [];
  });
}

/** Rendering is local: raw HTML and remote images never enter the reader. */

function classroomItems(summary: string): string[] {
  // Surface only existing action-like text. No generated dates or inferred task state.
  const result: string[] = [];
  let relevantSection = false;
  let fenced = false;
  for (const line of summary.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    if (/^#{1,6}\s/.test(line)) { relevantSection = /作业|考试|签到|考勤|小组|待办|重要事项|课后|通知|提醒/.test(line); continue; }
    const list = /^\s*(?:[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.、)]\s*)(.+)/.exec(line);
    if (list && (relevantSection || /(?:作业|考试|签到|考勤|小组任务|需提交|请提交|截止)/.test(list[1]))) {
      const value = list[1].replace(/\*\*|__|`/g, "").trim();
      if (value && !result.includes(value)) result.push(value);
    }
  }
  return result.slice(0, 20);
}

export function LectureReader({ account, course, initialLecture, onBack, onCreateTask }: {
  account: number; course: CourseSummary; initialLecture?: LectureRef; onBack: () => void;
  onCreateTask: (draft: TaskDraft) => void;
}) {
  const { state, error: connectionError, reload, revision } = useConnection(account);
  const baseKey = `${account}:${course.id}`;
  const initialMemory = memoryFor(baseKey);
  const [query, setQuery] = useState(initialMemory.query);
  const [search, setSearch] = useState(initialMemory.query);
  const [offset, setOffset] = useState(initialMemory.offset);
  const [items, setItems] = useState<LectureItem[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<LectureRef | undefined>(initialLecture ?? initialMemory.ref);
  const [body, setBody] = useState<LectureBody | null>(null);
  const [tab, setTab] = useState<ReadingTab>(initialMemory.tab);
  const [listBusy, setListBusy] = useState(true);
  const [bodyBusy, setBodyBusy] = useState(false);
  const [listError, setListError] = useState("");
  const [bodyError, setBodyError] = useState("");
  const [actionError, setActionError] = useState("");
  const [selection, setSelection] = useState("");
  const [detailRevision, setDetailRevision] = useState(0);
  const [syncBusy, setSyncBusy] = useState(false);
  const syncLock = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const epoch = useRef(0);
  const selectedKey = selected ? lectureKey(selected) : "";
  const bodyIdentity = body ? lectureKey(body) : "";
  const scrollKey = `${selectedKey}:${tab}`;
  const memory = useRef(initialMemory);
  const previousSource = useRef<string | undefined>(undefined);
  const tabId = useId();
  const readAttempt = useRef("");
  useEffect(() => {
    epoch.current += 1;
    const next = memoryFor(baseKey); memory.current = next;
    setQuery(next.query); setSearch(next.query); setOffset(next.offset); setSelected(initialLecture ?? next.ref); setTab(next.tab);
    setItems([]); setBody(null); setSelection(""); setActionError(""); previousSource.current = undefined;
    return () => { epoch.current += 1; };
  }, [baseKey]);
  useEffect(() => {
    if (!initialLecture) return;
    setSelected(initialLecture);
  }, [initialLecture && lectureKey(initialLecture)]);
  useEffect(() => {
    if (!state) return;
    if (!state.configured || state.locked) { setItems([]); setBody(null); setListBusy(false); setTotal(0); return; }
    if ((previousSource.current !== undefined && previousSource.current !== state.sourceId) || (selected && selected.sourceId !== state.sourceId)) {
      epoch.current += 1; setSelected(undefined); setBody(null); setQuery(""); setSearch(""); setOffset(0); setItems([]);
      memory.current = { query: "", offset: 0, tab: "summary", scroll: {}, listScroll: 0 }; readingMemory.set(baseKey, memory.current);
    }
    previousSource.current = state.sourceId;
  }, [state?.sourceId, state?.configured, state?.locked, baseKey]);
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(query); setOffset(0); }, 180);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => { memory.current.query = query; memory.current.offset = offset; memory.current.ref = selected; memory.current.tab = tab; }, [query, offset, selectedKey, tab]);
  useEffect(() => {
    if (!state) return;
    if (!state.configured || state.locked) { setItems([]); setListError(""); setListBusy(false); setTotal(0); return; }
    let alive = true; setListBusy(true); setListError("");
    void window.elearning.lectures.list(account, course.id, search, offset).then(result => {
      if (!alive) return;
      if (result.ok) {
        setItems(result.data.items); setTotal(result.data.total);
        setSelected(current => current ?? result.data.items[0]);
      } else setListError(result.error.message);
    }).catch(error => { if (alive) setListError(messageOf(error)); }).finally(() => { if (alive) setListBusy(false); });
    return () => { alive = false; };
  }, [account, course.id, state?.sourceId, state?.configured, state?.locked, search, offset, revision]);
  const selectedVersion = items.find(item => lectureKey(item) === selectedKey)?.summaryHash;
  useEffect(() => {
    if (!selected || !state?.configured || state.locked || selected.sourceId !== state.sourceId) { setBody(null); return; }
    let alive = true; setBodyBusy(true); setBodyError(""); setActionError(""); setSelection("");
    void window.elearning.lectures.detail(account, selected).then(result => {
      if (!alive) return;
      if (result.ok) setBody(result.data); else { setBody(null); setBodyError(result.error.message); }
    }).catch(error => { if (alive) { setBody(null); setBodyError(messageOf(error)); } }).finally(() => { if (alive) setBodyBusy(false); });
    return () => { alive = false; };
  }, [account, selectedKey, selectedVersion, state?.sourceId, state?.configured, state?.locked, detailRevision]);
  // Reading state is acknowledged only after persistence succeeds; failures can be retried in place.
  useEffect(() => {
    if (!body || bodyIdentity !== selectedKey || (body.read && !body.updated)) return;
    const key = `${bodyIdentity}:${body.summaryHash}:${detailRevision}`;
    if (readAttempt.current === key) return;
    readAttempt.current = key;
    let alive = true;
    void window.elearning.lectures.read(account, body).then(result => {
      if (!alive) return;
      if (result.ok) {
        setBody(current => current && lectureKey(current) === bodyIdentity ? { ...current, read: true, updated: false } : current);
        setItems(current => current.map(item => lectureKey(item) === bodyIdentity ? { ...item, read: true, updated: false } : item));
      } else setActionError(`已读状态未保存：${result.error.message}`);
    }).catch(error => { if (alive) setActionError(`已读状态未保存：${messageOf(error)}`); });
    return () => { alive = false; };
  }, [account, bodyIdentity, body?.summaryHash, detailRevision, selectedKey]);
  useEffect(() => {
    if (!body || bodyIdentity !== selectedKey || bodyBusy) return;
    const el=scrollRef.current,article=articleRef.current;
    if(!el||!article)return;
    const target=memory.current.scroll[scrollKey]??0;
    // Lazy Markdown and math fonts can arrive after the first frame.
    const restore=()=>{
      el.scrollTop=target;
      if(Math.abs(el.scrollTop-target)<2)observer.disconnect();
    };
    const observer=new ResizeObserver(restore);
    const stop=()=>observer.disconnect();
    observer.observe(article);
    el.addEventListener('wheel',stop);
    el.addEventListener('pointerdown',stop);
    el.addEventListener('keydown',stop);
    restore();
    return ()=>{stop();el.removeEventListener('wheel',stop);el.removeEventListener('pointerdown',stop);el.removeEventListener('keydown',stop)};
  }, [bodyIdentity, selectedKey, tab, bodyBusy]);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = memory.current.listScroll;
  }, [items.length]);
  useEffect(() => {
    function captureSelection() {
      const selectedText = window.getSelection();
      if (selectedText?.anchorNode && selectedText.focusNode && articleRef.current?.contains(selectedText.anchorNode) && articleRef.current.contains(selectedText.focusNode)) {
        setSelection(selectedText.toString().trim().slice(0, 12000));
      } else if (!document.querySelector("dialog[open]")) setSelection("");
    }
    document.addEventListener("selectionchange", captureSelection);
    return () => document.removeEventListener("selectionchange", captureSelection);
  }, []);
  function choose(item: LectureItem) {
    if (scrollRef.current) memory.current.scroll[scrollKey] = scrollRef.current.scrollTop;
    setSelected(item); setTab("summary");
  }
  function setReadingTab(next: ReadingTab) {
    if (scrollRef.current) memory.current.scroll[scrollKey] = scrollRef.current.scrollTop;
    setTab(next); setSelection("");
  }
  function createTask(text: string) {
    if (!body || bodyIdentity !== selectedKey) return;
    onCreateTask({ title: text.replace(/\s+/g, " ").slice(0, 120), notes: text, courseId: course.id, dueAt: null, repeat: "none", weekdays: [], endDate: null, checklist: [], reminders: [],
      lectureSource: { sourceId: body.sourceId, icourseCourseId: body.icourseCourseId, lectureId: body.lectureId, title: body.title } });
  }
  async function synchronize() {
    if (syncLock.current) return;
    syncLock.current = true;
    const current = epoch.current; setSyncBusy(true); setActionError("");
    try { const result = await window.elearning.lectures.sync(account); if (current === epoch.current) { if (!result.ok) setActionError(result.error.message); else { reload(); setDetailRevision(value => value + 1); } } }
    catch (error) { if (current === epoch.current) setActionError(messageOf(error)); }
    finally { syncLock.current = false; if (current === epoch.current) setSyncBusy(false); }
  }
  const actions = useMemo(() => classroomItems(body?.summary ?? ""), [body?.summary]);
  const headings = useMemo(() => headingEntries(body?.summary ?? ""), [body?.summary]);
  const tabs: { id: ReadingTab; label: string }[] = [{ id: "summary", label: "笔记正文" }];
  function tabKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex(item => item.id === tab);
    const next = event.key === "ArrowRight" ? (index + 1) % 3 : event.key === "ArrowLeft" ? (index + 2) % 3 : event.key === "Home" ? 0 : event.key === "End" ? 2 : -1;
    if (next < 0) return;
    event.preventDefault(); setReadingTab(tabs[next].id); document.getElementById(`${tabId}-${tabs[next].id}`)?.focus();
  }
  const visibleBody = body && bodyIdentity === selectedKey ? body : null;
  return <section className={`cc-reader ${visibleBody ? "cc-has-body" : ""}`} data-testid="lecture-reader" aria-label={`${course.displayName} 课堂笔记`}>
    <header className="cc-reader-header"><button onClick={onBack} aria-label="返回课程">‹ 返回课程</button><div><h2>{course.displayName}</h2><span className="cc-muted">课堂笔记</span></div><button className="cc-reader-sync" onClick={async () => {
      const result = await window.elearning.lectures.folder(account,course.id);
      if (!result.ok) setActionError(result.error.message);
    }}>笔记文件夹</button><button onClick={() => void synchronize()} disabled={syncBusy || state?.syncing || !state?.configured || state?.locked} aria-busy={syncBusy || state?.syncing}>{syncBusy || state?.syncing ? "读取中…" : "刷新笔记"}</button></header>
    <div className="cc-reader-layout">
      <aside className="cc-lecture-list" aria-label="课次列表"><label className="cc-search"><span className="cc-sr-only">搜索课次</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索笔记标题" aria-label="搜索课次" /></label>
        <div className="cc-list-status" role="status">{listBusy ? "正在读取课次…" : `${total} 次课`}</div>
        <div className="cc-lecture-rows" ref={listRef} onScroll={event => { memory.current.listScroll = event.currentTarget.scrollTop; }}>
          {listError && <ContentMessage tone="error" retry={reload}>{listError}</ContentMessage>}
          {!items.length && !listBusy && !listError && <p className="cc-muted cc-list-empty">{search ? "没有匹配的课次，试试其他关键词。" : "暂无课次"}</p>}
          {items.map(item => <button key={lectureKey(item)} className="cc-lecture-row" aria-pressed={lectureKey(item) === selectedKey} onClick={() => choose(item)}><time>{dateLabel(item.date)}</time><strong>{item.title}</strong><span><LectureBadge item={item} />{!item.hasSummary && <small className="cc-muted">空文件</small>}</span></button>)}
        </div>
        {total > 50 && <nav className="cc-pagination" aria-label="课次分页"><button disabled={offset === 0 || listBusy} onClick={() => { setOffset(Math.max(0, offset - 50)); memory.current.listScroll = 0; }}>上一页</button><span>{Math.floor(offset / 50) + 1} / {Math.ceil(total / 50)}</span><button disabled={offset + 50 >= total || listBusy} onClick={() => { setOffset(offset + 50); memory.current.listScroll = 0; }}>下一页</button></nav>}
      </aside>
      <div className="cc-reading-pane">
        <div className="cc-reading-toolbar"><div className="cc-reading-tabs" role="tablist" aria-label="笔记内容" onKeyDown={tabKeyboard}>{tabs.map(item => <button key={item.id} id={`${tabId}-${item.id}`} role="tab" tabIndex={tab === item.id ? 0 : -1} aria-selected={tab === item.id} aria-controls={`${tabId}-panel`} onClick={() => setReadingTab(item.id)}>{item.label}</button>)}</div><button disabled={!selection || !visibleBody} onMouseDown={event => event.preventDefault()} onClick={() => createTask(selection)} title="选中正文中的文字后可创建任务">选中文字建任务</button></div>
        <div className="cc-reading-scroll" ref={scrollRef} onScroll={event => { if (visibleBody) memory.current.scroll[scrollKey] = event.currentTarget.scrollTop; }}>
          <div className="cc-reading-content">
            {connectionError && <ContentMessage tone="error" retry={reload}>{connectionError}</ContentMessage>}
            {state?.error && <ContentMessage tone="error" retry={() => void synchronize()}>{state.error}</ContentMessage>}
            {actionError && <ContentMessage tone="error" retry={() => setDetailRevision(value => value + 1)}>{actionError}</ContentMessage>}
            {bodyBusy && !visibleBody && <p className="cc-muted" role="status">正在打开课堂笔记…</p>}
            {bodyError && <ContentMessage tone="error" retry={() => setDetailRevision(value => value + 1)}>{bodyError}</ContentMessage>}
            {!selected && !bodyBusy && state?.configured && <div className="cc-empty"><h3>本机课堂笔记</h3><p>打开本课程的笔记文件夹，放入 UTF-8 编码的 .md 或 .txt 文件，然后点击「刷新笔记」。每个文件对应一次课，按修改时间排列。</p></div>}
            {visibleBody && <><header className="cc-article-heading"><time>{dateLabel(visibleBody.date)}</time><h1>{visibleBody.title}</h1><p>{visibleBody.courseTitle}{visibleBody.teacher && `　${visibleBody.teacher}`}</p><small>来自本机文件，仅在你选择生成复习内容时才交给所选模型处理。</small></header>
              {tab === "summary" && headings.length > 2 && <details className="cc-toc"><summary>本次课目录</summary><nav aria-label="本次课目录">{headings.map(heading => <button key={heading.id} style={{ paddingLeft: 12 + Math.min(heading.level - 1, 3) * 12 }} onClick={() => { const target = scrollRef.current?.querySelector<HTMLElement>(`#${heading.id}`); if (target) { target.setAttribute("tabindex", "-1"); target.scrollIntoView({ block: "start", behavior: "auto" }); target.focus({ preventScroll: true }); } }}>{heading.title}</button>)}</nav></details>}
              <article className="cc-article" ref={articleRef} role="tabpanel" id={`${tabId}-panel`} aria-labelledby={`${tabId}-${tab}`} tabIndex={0}>
                {tab === "summary" && (visibleBody.summary ? <LectureMarkdown text={visibleBody.summary} onError={setActionError} /> : <p className="cc-muted">笔记文件为空。</p>)}
              </article>
              {tab === "summary" && actions.length > 0 && <section className="cc-classroom-items" aria-label="课堂事项"><h2>课堂事项</h2><p className="cc-muted">摘自本次笔记。加入任务前，请确认具体要求和日期。</p><ul>{actions.map((text, index) => <li key={index}><p>{text}</p><button onClick={() => createTask(text)}>加入个人任务</button></li>)}</ul></section>}
              {visibleBody.error && <ContentMessage tone="error">上游处理提示：{visibleBody.error}</ContentMessage>}
              <footer className="cc-source-note">来源：本机笔记文件夹{visibleBody.processedAt && `　更新于 ${dateLabel(visibleBody.processedAt)}`}</footer>
            </>}
          </div>
        </div>
      </div>
    </div>
  </section>;
}
