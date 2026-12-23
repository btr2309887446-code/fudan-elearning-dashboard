import { app, BrowserWindow, ipcMain, Menu, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { desktopData, type WidgetData, type WidgetNote } from '../core/widget.ts';
import { unifyTasks } from '../core/workspace.ts';
import type { Snapshot } from '../core/types.ts';
import { lectureKey } from '../core/lectures.ts';
import type { LectureService } from './lectures/service.ts';
import { atomicJson, type WorkspaceStore } from './workspace-store.ts';

type Options = {
  current:()=>Snapshot|null; store:()=>WorkspaceStore; lectures:()=>LectureService;
  navigate:(target:Record<string,string>)=>void; changed:()=>void; lifecycle:()=>void;
};
type Config = { enabled:boolean; locked:boolean; scale:number; opacity:number; x?:number; y?:number };
export function desktopWidget(opts:Options) {
  const file=join(app.getPath('userData'),'desktop-widget.json');
  let config:Config={enabled:false,locked:false,scale:1,opacity:1};
  if(existsSync(file)) try {
    const c=JSON.parse(readFileSync(file,'utf8'));
    if(typeof c.enabled==='boolean' && [0.85,1,1.15].includes(c.scale) && [0.75,0.9,1].includes(c.opacity)) config=c;
  } catch { /* Leave an unreadable file intact until the next explicit change. */ }
  const url=!app.isPackaged && process.env.ELECTRON_RENDERER_URL ? new URL('widget.html',process.env.ELECTRON_RENDERER_URL).href
    : pathToFileURL(join(__dirname,'../renderer/widget.html')).href;
  let win:BrowserWindow|null=null, last:WidgetData|undefined, revision=0, ready=false;
  let undo:{owner:number;id:string;expires:number}|undefined;
  function valid(e:IpcMainEvent|IpcMainInvokeEvent) {
    return !!win && e.sender===win.webContents && e.senderFrame===win.webContents.mainFrame && e.senderFrame.url===url;
  }
  function save(patch:Partial<Config>){
    const next={...config,...patch};atomicJson(file,next,false);config=next;
  }
  function layout(){
    if(!win)return;
    const {x,y}=config;
    const positioned=Number.isInteger(x)&&Number.isInteger(y);
    const a=(positioned?screen.getDisplayNearestPoint({x:x!,y:y!}):screen.getPrimaryDisplay()).workArea;
    const scale=Math.min(config.scale,a.height/432,a.width/348);
    const width=Math.round(348*scale),height=Math.round(432*scale);
    win.setBounds({width,height,x:Math.max(a.x,Math.min(a.x+a.width-width,positioned?x!:a.x+a.width-width-24)),
      y:Math.max(a.y,Math.min(a.y+a.height-height,positioned?y!:a.y+24))});
    win.webContents.setZoomFactor(scale); win.setOpacity(config.opacity);
  }
  async function refresh(){
    const n=++revision, s=opts.current();
    if(!ready||!win)return;
    if(!s){last=undefined;undo=undefined;win.hide();win.webContents.send('widget:data',null);return;}
    const owner=s.profile.id;
    if(last && last.owner!==owner){win.hide();last=undefined;undo=undefined;}
    try {
      const data=desktopData(s,opts.store().read(owner),Date.now());
      let notes:WidgetNote[]=[],hint='暂无课堂笔记';
      try {
        const svc=opts.lectures(), state=await svc.state(owner);
        if(state.locked||!state.configured)hint='暂无本机笔记';
        else {
          const ids=[...new Set(state.bindings.map(b=>b.canvasCourseId))].filter(id=>s.courses.some(c=>c.id===id));
          const pages=await Promise.all(ids.map(id=>svc.list(owner,id)));
          notes=pages.flatMap(p=>p.items.slice(0,2)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,2)
            .map(i=>({id:lectureKey(i),title:i.title,course:i.courseTitle,date:i.date,read:i.read}));
        }
      } catch { hint='笔记暂不可用，请检查文件'; }
      if(!win||n!==revision||opts.current()?.profile.id!==owner)return;
      last={...data,owner,notes,hint,locked:config.locked};
      win.webContents.send('widget:data',last);
      if(!win.isVisible()) win.showInactive();
    } catch { if(n===revision){last=undefined;win?.hide();} }
  }
  function menu(){
    const choose=(field:'scale'|'opacity', values:number[])=>values.map(v=>({
      label:Math.round(v*100)+'%', type:'radio' as const, checked:config[field]===v,
      click:()=>{save({[field]:v});layout();}
    }));
    Menu.buildFromTemplate([
      {label:'锁定位置',type:'checkbox',checked:config.locked,click:()=>{save({locked:!config.locked});void refresh();}},
      {label:'组件大小',submenu:choose('scale',[0.85,1,1.15])},
      {label:'不透明度',submenu:choose('opacity',[0.75,0.9,1])},
      {label:'移回右上角',click:()=>{save({x:undefined,y:undefined});layout();}},
      {label:'隐藏桌面组件',click:()=>{enable(false);opts.navigate({page:'settings'});}},
    ]).popup();
  }
  function open(){
    if(win)return;
    const w=win=new BrowserWindow({show:false,width:348,height:432,frame:false,transparent:true,hasShadow:false,
      resizable:false,focusable:false,skipTaskbar:true,fullscreenable:false,backgroundColor:'#00000000',
      webPreferences:{preload:join(__dirname,'../preload/widget.js'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
    w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    w.webContents.on('will-navigate',e=>e.preventDefault());
    w.webContents.on('context-menu',menu);
    w.on('moved',()=>{if(w.isVisible()&&!config.locked){const [x,y]=w.getPosition();save({x,y});}});
    const timer=setInterval(refresh,60000);
    screen.on('display-removed',layout);screen.on('display-metrics-changed',layout);
    w.once('closed',()=>{clearInterval(timer);screen.off('display-removed',layout);screen.off('display-metrics-changed',layout);
      if(win===w){win=null;ready=false;last=undefined;undo=undefined;revision++;}});
    w.once('show',()=>{
      if(process.platform!=='win32')return;
      const exe=join(app.isPackaged?process.resourcesPath:join(__dirname,'../../build'),'widget-layer.exe');
      const child=spawn(exe,[String(w.getNativeWindowHandle().readBigUInt64LE()),String(process.pid)],{windowsHide:true,stdio:'ignore'});
      child.on('error',()=>console.warn('无法启用桌面贴底模式'));
      w.once('closed',()=>child.kill());
    });
    void w.loadURL(url);
  }
  function enable(enabled:boolean){
    save({enabled});if(enabled)open();else win?.destroy();
    BrowserWindow.getAllWindows().filter(w=>w!==win).forEach(w=>w.webContents.send('widget:visibility',enabled));
    opts.lifecycle();return enabled;
  }
  ipcMain.on('widget:ready',e=>{if(valid(e)){ready=true;layout();void refresh();}});
  ipcMain.handle('widget:action',(e,owner:number,action:string,id:string)=>{
    const s=opts.current();
    if(!valid(e)||!s||!last||last.owner!==owner||s.profile.id!==owner||typeof id!=='string')return false;
    const task=last.tasks.find(t=>t.id===id),exam=last.exams.find(p=>p.id===id);
    const nav=(target:Record<string,string>)=>opts.navigate({...target,widget:String(owner)});
    if(action==='menu')menu();
    else if(action==='home')nav({page:'today'});
    else if(action==='tasks')nav({page:'tasks'});
    else if(action==='new')nav({page:'tasks',create:'yes'});
    else if(action==='settings')nav({page:'settings'});
    else if(action==='courses')nav({page:'courses'});
    else if(action==='task'&&task)nav({page:'tasks',task:id});
    else if(action==='exam'&&exam)nav(exam.task ? {page:'tasks',task:id} : {page:'courses',plan:id,courseId:String(exam.courseId)});
    else if(action==='note'&&last.notes.some(i=>i.id===id))nav({page:'courses',lecture:id});
    else if((action==='done'&&task?.personal)||(action==='undo'&&undo?.owner===owner&&undo.id===id&&undo.expires>Date.now())){
      try{
        const store=opts.store(), item=unifyTasks(s,store.read(owner)).find(t=>t.id===id);
        if(!item?.seriesId||!item.key||item.completed!==(action==='undo'))return false;
        store.mutate(owner,{type:'complete',items:[{seriesId:item.seriesId,key:item.key}],completed:action==='done'});
        undo=action==='done'?{owner,id,expires:Date.now()+7000}:undefined;
        opts.changed();void refresh();
      }catch{return false;}
    }else return false;
    return true;
  });
  if(config.enabled)open();
  return {enabled:()=>config.enabled,enable,refresh,window:()=>win};
}
