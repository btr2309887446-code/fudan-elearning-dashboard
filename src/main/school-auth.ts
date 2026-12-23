import { beginLogin, checkCaptcha, completeLogin, PORTAL_BASE, ID_BASE, type SchoolService } from '../core/uis.ts';
import { CanvasError, LoginError } from '../core/errors.ts';
import { CookieJar } from '../core/cookies.ts';
import { HttpClient } from '../core/http.ts';

export function expiredCanvas(error:unknown) {
  if (!(error instanceof CanvasError)) return false;
  if (error.isAuthFailure) return true;
  return error.status===200 && /id\.fudan\.edu\.cn|统一身份认证|\/login\/cas/.test(error.body);
}

// The caller must supply the credentials of an already verified Canvas account.
// Never send a password to Canvas or the portal: both tickets come from UIS.
export async function schoolLogin(service:SchoolService, username:string, password:string, current:()=>boolean) {
  const ctx = await beginLogin({service,timeoutMs:15000});
  const captcha = await checkCaptcha(ctx,username,true);
  if (captcha.required) throw new LoginError('captcha_required','需要手动输入验证码');
  if (!current()) throw new Error('账号已切换');
  return (await completeLogin(ctx,{username,password},{timeoutMs:15000})).jar;
}

export function portalCookies(jar:CookieJar) {
  const cookies = jar.all().filter(c=>c.domain===new URL(PORTAL_BASE).hostname && (!c.expires||c.expires>Date.now()))
    .map(c=>({url:PORTAL_BASE,name:c.name,value:c.value,path:c.path,secure:true,httpOnly:c.httpOnly,
      expirationDate:c.expires ? c.expires/1000 : undefined}));
  if (!cookies.length) throw new LoginError('protocol','未获得教务系统会话');
  return JSON.stringify(cookies);
}

export async function linkPortal(jar:CookieJar, username:string,password:string,current:()=>boolean) {
  // Try single sign-on first. Canvas cookies never enter the portal's cookie jar.
  const isolated = CookieJar.fromJSON(jar.all().filter(c=>c.domain===new URL(ID_BASE).hostname));
  const response = await new HttpClient(isolated).request(PORTAL_BASE+'/student/for-std/exam-arrange',{timeoutMs:12000});
  if(!current()) throw Error('账号已切换');
  const origin = new URL(response.url).origin;
  if (origin===PORTAL_BASE && response.status===200) return portalCookies(isolated);
  if (origin!==ID_BASE || response.status!==200) throw Error('教务系统暂时不可用');
  return portalCookies(await schoolLogin('portal',username,password,current));
}

// Serialize both services so simultaneous expiry cannot submit a rejected
// password twice. Coalesce duplicate requests and ignore stale account results.
export class RenewalQueue {
  private tail = Promise.resolve();
  private pending = new Map<SchoolService,Promise<CookieJar>>();
  private last = new Map<SchoolService,number>();
  private stopped = false;
  run(service:SchoolService, current:()=>boolean, login:()=>Promise<CookieJar>, pause:()=>void) {
    const existing=this.pending.get(service);
    if(existing) return existing;
    const task = this.tail.then(async()=>{
      if(this.stopped || !current() || Date.now()-(this.last.get(service)??0)<60000)
        throw new LoginError('session_expired','请在设置中重新登录');
      this.last.set(service,Date.now());
      try {
        const jar = await login();
        if(!current()) throw Error('账号已切换');
        return jar;
      } catch(error) {
        if(current() && error instanceof LoginError && !['network','maintenance'].includes(error.kind)) {
          this.stopped=true;
          pause();
        }
        throw error;
      }
    }).finally(()=>this.pending.delete(service));
    this.tail=task.then(()=>{},()=>{});
    this.pending.set(service,task);
    return task;
  }
}
