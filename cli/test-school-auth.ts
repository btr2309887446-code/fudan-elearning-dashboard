import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { CookieJar } from '../src/core/cookies.ts';
import { CanvasError, LoginError } from '../src/core/errors.ts';
import { CANVAS_BASE, ID_BASE, PORTAL_BASE } from '../src/core/uis.ts';
import { expiredCanvas, linkPortal, portalCookies, RenewalQueue, schoolLogin } from '../src/main/school-auth.ts';

const pub = generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({format:'der',type:'spki'}).toString('base64');
const previous = globalThis.fetch;
let target = CANVAS_BASE, submissions=0, captcha=false, outage=false, reject=false, sso=false;
const active = ()=>true;
const login=(service:'canvas'|'portal')=>schoolLogin(service,'example','example-password',active);
const redirect=(location:string)=>new Response('',{status:302,headers:{location}});
globalThis.fetch = async(input,init)=>{
  const u=new URL(String(input));
  assert(!String(init?.body).includes('example-password'));
  if(u.origin===ID_BASE){
    if(u.pathname==='/ac/')return new Response('login');
    if(u.pathname.endsWith('/getJsPublicKey'))return Response.json({data:pub});
    if(u.pathname.endsWith('/queryAuthMethods'))return Response.json({data:[{moduleCode:'userAndPwd',authChainCode:'example'}]});
    if(u.pathname.endsWith('/verifyCodeIsNeed'))return outage?new Response('unavailable',{status:503}):Response.json({result:captcha});
    if(u.pathname.endsWith('/authExecute')){
      submissions++;
      return reject?Response.json({code:401,message:'用户名或密码错误'}):Response.json({code:200,loginToken:'fake'});
    }
    if(u.pathname.endsWith('/authnEngine'))return new Response('<form id="logon" action="'+target+'/callback"><input id="ticket" value="fake"></form>');
  } else if(u.origin===PORTAL_BASE||u.origin===CANVAS_BASE){
    if(u.origin===PORTAL_BASE)assert(!JSON.stringify(init?.headers).includes('canvas-private'));
    if(u.pathname==='/callback'||(sso&&u.origin===PORTAL_BASE))
      return new Response('ok',{headers:{'set-cookie':'session=example; Secure; HttpOnly; Path=/'}});
    target=u.origin;
    return redirect(ID_BASE+'/ac/#/login?lck=sample&entityId=example');
  }
  throw Error('unexpected request');
};
try{
  const jar=await login('canvas');
  jar.setFromResponse(CANVAS_BASE,['canvas-private=example; Path=/; Domain=fudan.edu.cn']);
  sso=true;
  assert.equal(JSON.parse(await linkPortal(jar,'example','example-password',active)).length,1);
  assert.equal(submissions,1);
  sso=false;
  const linked=await linkPortal(jar,'example','example-password',active);
  assert.equal(JSON.parse(linked)[0].url,PORTAL_BASE);
  assert.equal(submissions,2);
  assert.equal(portalCookies(await login('portal')),linked);
  captcha=true;
  await assert.rejects(login('canvas'),(e:unknown)=>e instanceof LoginError && e.kind==='captcha_required');
  captcha=false;outage=true;
  await assert.rejects(login('portal'),/未提交密码/);
  assert.equal(submissions,3);
  outage=false;reject=true;
  const q=new RenewalQueue();
  let pauses=0;
  const requests=(['canvas','portal','canvas'] as const).map(k=>q.run(k,active,()=>login(k),()=>pauses++));
  assert((await Promise.allSettled(requests)).every(r=>r.status==='rejected'));
  assert.equal(submissions,4);
  assert.equal(pauses,1);
  const q2=new RenewalQueue();
  let valid=true;
  await assert.rejects(q2.run('portal',()=>valid,async()=>{valid=false;return new CookieJar()},()=>{}),/账号已切换/);
  assert(expiredCanvas(new CanvasError(401,'','')));
  assert(!expiredCanvas(new CanvasError(503,'','')));
  assert(!expiredCanvas(Error('network')));
  console.log('School auth: shared sign-in, CAS reuse, renewal, cancellation, network and captcha checks passed');
}finally{ globalThis.fetch=previous; }
