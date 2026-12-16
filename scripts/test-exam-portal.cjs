const {app}=require('electron');
const assert=require('node:assert/strict');
const {fetchFinals}=require('../src/main/exam-source.ts');
const {syncFinals}=require('../src/core/finals.ts');
let room='--', time='13:00';
app.on('session-created',s=>{
  s.protocol.handle('https',async req=>{
    const u=new URL(req.url);
    assert.equal(u.hostname,'fdjwgl.fudan.edu.cn');
    if (room==='A102') assert.equal((await s.cookies.get({url:req.url,name:'fixture'}))[0].value,'example');
    await s.cookies.set({url:req.url,name:'fixture',value:'example',path:'/student',secure:true,httpOnly:true});
    return new Response('学号：123456<table><tr><td>测试课 ABC100.01 （闭卷） 期末</td><td>2027-01-05 '+time+'~15:00</td><td>示例校区<br>'+room+'</td><td>备注</td></tr></table><div hidden><table><tr><td>历史课 期末</td><td></td><td></td></tr></table></div>',{headers:{'Content-Type':'text/html;charset=UTF-8'}});
  });
});
app.whenReady().then(async()=>{
  const ac=new AbortController();
  const s={profile:{id:7},courses:[{termName:'测试',name:'ABC100.01 测试课',id:1}],terms:[{isCurrent:true,name:'测试'}]};
  let data={version:1,account:7,series:[],baselines:{},changes:[]};
  let saved;
  for(let i=0;i<4;i++){
    if(i===1)room='A102';
    if(i===2)time='13:30';
    const result=await fetchFinals('123456',saved,null,i===0,ac.signal);
    saved=result.cookies;
    assert.equal(JSON.parse(saved).length,1);
    data=syncFinals(s,data,result.rows,new Date().toISOString(),require('node:crypto').randomUUID);
    assert.equal(data.changes.length,Math.min(i,2));
    assert.equal(data.series.length,1);
  }
  room='--';
  await assert.rejects(fetchFinals('876543',undefined,null,true,ac.signal),/账号与当前看板不一致/);
  console.log('Electron finals portal fixture passed',data.changes.map(c=>c.after));
}).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>app.exit(process.exitCode||0));
app.on('window-all-closed',()=>{});
