const noArgs = new Set(['prefs:get', 'auth:status', 'auth:remembered', 'auth:logout', 'data:cached', 'data:clear', 'app:version', 'llm:get', 'files:root', 'files:pickRoot', 'files:cancel']);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const str = (v: unknown, max = 32768) => typeof v === 'string' && v.length <= max;
const optional = (v: unknown, test: (v: unknown) => boolean) => v === undefined || test(v);
const provider = (v:unknown) => object(v) && str(v.baseUrl,2048) && str(v.model,256);
export function validateIpc(channel: string, args: unknown[]): void {
  const reject = () => { throw Error('请求参数无效，请重新打开当前页面'); };
  if (args.length > 5 || JSON.stringify(args).length > 2 * 1024 * 1024) reject();
  if (noArgs.has(channel)) { if (args.length) reject(); return; }
  const [a,b,c,d] = args;
  if(channel==='course:syllabi'){
    if(!id(a)||args.length!==1)reject();
    return;
  }
  if (channel==='exam:sync') {
    if (!id(a) || args.length!==2 || typeof b!=='string' || !['status','check','connect'].includes(b)) reject();
    return;
  }
  if (channel === 'widget:enabled') {
    if (args.length !== 1 || !optional(a, v => typeof v === 'boolean')) reject();
    return;
  }
  if (channel.startsWith('review:')) {
    if (!id(a)) reject();
    if(channel==='review:provider' && args.length===1)return;
    if(channel==='review:configure' && args.length===2 && (b===null || (object(b) && provider(b) && str(b.apiKey,8192))))return;
    if(channel==='review:stopTutor' && args.length===1)return;
    if(channel==='review:export' && args.length===2 && str(b,100))return;
    if(channel==='review:chapter' && args.length===3 && id(b) && object(c) && id(c.part) &&
      optional(c.provider,provider) && str(c.focus,300) && optional(c.redo,v=>typeof v==='boolean') &&
      (c.source===null || (object(c.source) && ['sourceId','lectureId','icourseCourseId','summaryHash'].every(k=>str((c.source as Record<string,unknown>)[k],299)))) &&
      optional(c.syllabus,v=>str(v,64)&&!!v) && optional(c.assignmentId,id) && optional(c.text,v=>str(v,60000)) &&
      [!!c.source,c.syllabus!==undefined,c.assignmentId!==undefined,c.text!==undefined].filter(Boolean).length===1)return;
    if (channel === 'review:preview' && (!str(b,10) || args.length !== 2)) reject();
    if (channel === 'review:prepare' && (!id(b) || !Array.isArray(c) || c.length > 30 || !c.every(v=>object(v) && ['sourceId','icourseCourseId','lectureId'].every(k=>str(v[k],299))))) reject();
    if (['review:generate','review:cancel'].includes(channel) && !str(b,100)) reject();
    if (channel === 'review:generate' && !id(c)) reject();
    if (!['review:preview','review:prepare','review:generate','review:cancel'].includes(channel)) reject();
    return;
  }
  if (channel.startsWith('lectures:') || channel.startsWith('workspace:') || channel === 'course:introduction') {
    if (!id(a)) reject();
    if (channel === 'workspace:mutate' && (!object(b) || !str(b.type, 80))) reject();
    if (channel.startsWith('lectures:') && !['lectures:state','lectures:sync','lectures:folder','lectures:list','lectures:detail','lectures:read'].includes(channel)) reject();
    if (channel === 'lectures:folder' && (args.length !== 2 || !id(b))) reject();
    if (['lectures:detail','lectures:read'].includes(channel) && (!object(b) || !['sourceId','icourseCourseId','lectureId'].every(k=>str(b[k],500)))) reject();
    if (channel === 'lectures:list' && (!id(b) || !optional(c,v=>str(v,500)) || !optional(d,id))) reject();
    if (channel === 'course:introduction' && (!id(b) || !optional(c,v=>typeof v==='boolean'))) reject();
    return;
  }
  if (['auth:prepare','auth:checkCaptcha','shell:open','files:reveal'].includes(channel)) { if (!str(a)) reject(); return; }
  if (!object(a) && !(channel === 'data:snapshot' && a === undefined)) reject();
  if (!object(a)) return;
  if (channel === 'auth:submit' && (!str(a.username,200) || !str(a.password,4096) || !optional(a.captchaCode,v=>str(v,200)) || !optional(a.remember,v=>typeof v==='boolean') || !optional(a.useRememberedPassword,v=>typeof v==='boolean'))) reject();
  if (channel === 'llm:set' && (!['baseUrl','model','apiKey'].every(k=>optional(a[k],v=>str(v,32768))) || !['enabled','clearApiKey'].every(k=>optional(a[k],v=>typeof v==='boolean')))) reject();
  if (channel.startsWith('files:') && !id(a.courseId)) reject();
  if (channel === 'files:download' && !optional(a.fileIds,v=>Array.isArray(v)&&v.every(id))) reject();
  if (channel.startsWith('assignment:') && (!id(a.courseId)||!id(a.assignmentId))) reject();
  if (channel === 'assignment:summarise' && (!str(a.name)||!str(a.description,1024*1024))) reject();
  if (channel === 'data:snapshot' && !['force','full'].every(k=>optional(a[k],v=>typeof v==='boolean'))) reject();
}

export function safeExternalUrl(value: string): string | undefined {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined; }
  catch { return undefined; }
}
