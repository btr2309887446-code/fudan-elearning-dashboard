const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const {mkdtempSync,readFileSync}=require('node:fs');
const {join}=require('node:path');
const {generateKeyPairSync}=require('node:crypto');
const root=mkdtempSync(join(require('node:os').tmpdir(),'school-login-'));
app.setPath('userData',root);
const pub=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({format:'der',type:'spki'}).toString('base64');
const portal='https://fdjwgl.fudan.edu.cn',canvas='https://elearning.fudan.edu.cn',uis='https://id.fudan.edu.cn';
let destination,expired=false,portalExpired=false,attempts=0;
const redirect=location=>new Response('',{status:302,headers:{location}});
global.fetch=async(input,init)=>{
  const u=new URL(String(input));
  if(u.origin===uis) {
    if(u.pathname==='/ac/')return new Response('login');
    if(u.pathname.endsWith('/getJsPublicKey'))return Response.json({data:pub});
    if(u.pathname.endsWith('/queryAuthMethods'))return Response.json({data:[{moduleCode:'userAndPwd',authChainCode:'example'}]});
    if(u.pathname.endsWith('/verifyCodeIsNeed'))return Response.json({result:false});
    if(u.pathname.endsWith('/authExecute')){attempts++;return Response.json({code:200,loginToken:'fake'});}
    if(u.pathname.endsWith('/authnEngine'))return new Response('<form id="logon" action="'+destination+'/callback"><input id="ticket" value="fake"></form>');
  }
  if(u.origin===canvas||u.origin===portal){
    if(u.pathname==='/callback'){
      if(u.origin===canvas)expired=false;
      else portalExpired=false;
      return new Response('ok',{headers:{'set-cookie':'session=example'+attempts+'; Secure; HttpOnly; Path=/'}});
    }
    if(u.pathname==='/login/cas'||u.origin===portal){
      destination=u.origin;
      return redirect(uis+'/ac/#/login?lck=test&entityId=example');
    }
    if(expired)return new Response('invalid',{status:401});
    if(u.pathname.endsWith('/profile'))return Response.json({id:7,name:'Test',login_id:'123456'});
    if(u.pathname.endsWith('/courses'))return Response.json([{id:5,name:'ABC100.01 Example',course_code:'ABC100.01',workflow_state:'available',term:{id:1,name:'test',start_at:'2020-01-01',end_at:'2035-01-01'}}]);
    return Response.json([]);
  }
  throw Error('unexpected URL');
};
app.on('session-created',ses=>{
  ses.protocol.handle('https',async req=>{
    const u=new URL(req.url);
    if(u.origin===uis)return new Response('login');
    if(u.origin!==portal)return new Response('',{status:404});
    const cookies=await ses.cookies.get({url:req.url,name:'session'});
    if(!cookies.length||portalExpired)return redirect(uis+'/ac/');
    return new Response('<table><tr><td>示例 ABC100.01 （闭卷） 期末</td><td>2027-01-05 13:00~15:00</td><td>校区 A103</td></tr></table>',{headers:{'Content-Type':'text/html;charset=UTF-8'}});
  });
});
require('../out/main/index.js');
app.whenReady().then(async()=>{
  const main=BrowserWindow.getAllWindows()[0];
  const run=cmd=>main.webContents.executeJavaScript('window.elearning.'+cmd);
  await new Promise(r=>setTimeout(r,1300));
  const submit=remember=>run('auth.submit('+JSON.stringify({username:'123456',password:'dummy-secret',remember})+')');
  const sync=()=>run('data.snapshot({force:true})');
  assert((await submit(true)).ok);
  const first=await sync();
  assert(first.ok,JSON.stringify(first.error));
  const status=await run("exams(7,'status')");
  assert.match(status,/已核对 1/,status);
  assert.equal(attempts,2);
  assert(!readFileSync(join(root,'prefs.json'),'utf8').includes('dummy-secret'));
  expired=true;portalExpired=true;
  const second=await sync();
  assert(second.ok,JSON.stringify(second.error));
  assert.match(await run("exams(7,'status')"),/已核对 1/);
  assert.equal(attempts,4);
  assert((await sync()).ok);
  assert.equal(attempts,4);
  assert((await submit(false)).ok);
  assert((await sync()).ok);
  assert.equal(attempts,6);
  assert(!(await run('auth.remembered()')).hasRememberedPassword);
  expired=true;portalExpired=true;
  assert(!(await sync()).ok);
  assert.equal(attempts,6);
  assert((await run('auth.logout()')).ok);
  assert(!(await run('auth.status()')).data.loggedIn);
  console.log('Electron school login and double expiry, remember off, logout passed');
}).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>app.exit(process.exitCode||0));
