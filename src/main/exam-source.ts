import { BrowserWindow, dialog, session, type CookiesSetDetails } from 'electron';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { CookieJar } from '../core/cookies.ts';

const portal = 'https://fdjwgl.fudan.edu.cn';

const identity = 'https://id.fudan.edu.cn';
const path = '/student/for-std/exam-arrange';
const loginHint = '请在设置中重新登录两个系统或单独验证教务系统，原考试安排已保留';
export class ExamError extends Error {}
export class ExamLoginRequired extends ExamError {}

// Use a fresh non-persistent partition. Never expose the dashboard preload or its
// credentials to the campus site. Only a foreground operation may show login UI.
export async function fetchFinals(login:string, saved:string|undefined, jar:CookieJar|null,
  interactive:boolean, signal:AbortSignal) {
  const ses = session.fromPartition('finals-'+randomUUID(),{cache:false});
  ses.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.on('will-download',e=>e.preventDefault());
  const win = new BrowserWindow({show:false,width:1000,height:750,autoHideMenuBar:true,
    webPreferences:{session:ses, sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  const allowed = (url:string)=>[portal,identity].includes(new URL(url).origin);
  win.webContents.on('will-navigate',(e,url)=>{if(!allowed(url))e.preventDefault();});
  win.webContents.on('will-redirect',(e,url,_inPlace,main)=>{if(main&&!allowed(url))e.preventDefault();});
  const close = ()=>{if(!win.isDestroyed()) win.destroy();};
  signal.addEventListener('abort',close);
  const timeout = setTimeout(close,interactive?900000:35000);
  const check = ()=>{
    if(signal.aborted || win.isDestroyed()) throw new ExamError('教务连接已关闭或超时，原安排已保留');
  };
  try {
    check();
    if (!interactive && saved) {
      const cookies:CookiesSetDetails[] = JSON.parse(saved);
      for(const cookie of cookies) if(cookie.url===portal && (!cookie.expirationDate||cookie.expirationDate>Date.now()/1000))
        await ses.cookies.set({...cookie,url:portal+path});
    }
    if (!interactive && jar) {
      for(const c of jar.all()) if(c.domain==='id.fudan.edu.cn' && (!c.expires||c.expires>Date.now())) {
        await ses.cookies.set({url:identity+c.path,name:c.name,value:c.value,path:c.path,secure:true,httpOnly:c.httpOnly});
      }
    }
    await win.loadURL(portal+path);
    let redirected = false;
    for(let n=0;n<64;n++){
      check();
      const url = new URL(win.webContents.getURL());
      if(url.origin===identity) {
        // CAS may briefly render an intermediate page before returning to the portal.
        if (!interactive && n>10) throw new ExamLoginRequired(loginHint);
        if (interactive) {
          if(!win.isVisible()) win.show();
          n=-1;
        }
        await delay(300);
        continue;
      }
      if (!redirected && url.origin===portal && !url.pathname.startsWith(path) && !win.webContents.isLoadingMainFrame()) {
        redirected=true;
        await win.loadURL(portal+path);
        continue;
      }
      if(url.origin===portal && url.pathname.startsWith(path) && !win.webContents.isLoadingMainFrame()){
        const rows:unknown = await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('tr'))
          .filter(r=>r.getClientRects().length>0 && r.cells.length>=3 && r.cells[0].innerText.includes('期末'))
          .map(r=>Array.from(r.cells).slice(0,3).map(c=>c.innerText.trim()).join(' ').replace(/\\s+/g,' ').trim())`);
        if(Array.isArray(rows)&&rows.length && rows.length<=200 && rows.every(r=>typeof r==='string' && r.length<2048)){
          if(interactive) {
            // The exam page sometimes has no student number. Require a deliberate
            // account binding in that case; never infer identity from course names.
            const displayed = await win.webContents.executeJavaScript(String.raw`document.body.innerText.match(/学号\s*[:：]?\s*([0-9]{6,18})/)?.[1] || ''`);
            if (displayed && displayed!==login) throw new ExamError('教务账号与当前看板不一致，未导入');
            if (!displayed) {
              win.show();
              const choice = await dialog.showMessageBox(win,{type:'question',
                message:'确认这是当前看板账号的考试安排？',
                detail:'教务页面未显示学号。请核对背后的考试列表，确认这 '+rows.length+' 场考试属于看板账号 '+login+'。确认后将在本机自动同步。',
                buttons:['确认关联','取消'],defaultId:1,cancelId:1});
              check();
              if(choice.response!==0) throw new ExamError('未关联教务账号，原考试安排已保留');
            }
          }
          const cookies = (await ses.cookies.get({url:portal+path})).filter(c=>c.domain==='fdjwgl.fudan.edu.cn'||c.domain==='.fdjwgl.fudan.edu.cn')
            .map(c=>({url:portal,name:c.name,value:c.value,path:c.path,secure:true,httpOnly:c.httpOnly,expirationDate:c.expirationDate}));
          return {rows: rows as string[],cookies:JSON.stringify(cookies)};
        }
      }
      await delay(250);
    }
    throw new ExamError('未读到期末考试表格，已保留原安排');
  } catch (error) {
    check();
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort',close);
    close();
    await ses.clearStorageData().catch(()=>{});
  }
}
