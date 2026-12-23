import type { LectureBody } from '../core/lectures.ts';
import type { Provider, ProviderInput } from './review-kit.ts';
import { chapter, paragraphs, tutorMessages } from './review-local.ts';

export function destination(input:Provider):Provider {
  const invalid = '请填写 HTTPS 接口地址，不含用户名、密码、查询参数或片段';
  let url:URL;
  try { url = new URL(input.baseUrl.trim()); } catch { throw Error(invalid); }
  if (url.protocol !== 'https:' || url.username || url.password || /[?#\\]/.test(input.baseUrl))
    throw Error(invalid);
  const path = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') || '/v1';
  const model = input.model.trim();
  if (!model || /\s/.test(model)) throw Error('请填写模型 ID，不能包含空格');
  return {baseUrl:url.origin + path, model};
}

export function resolveProvider(input:ProviderInput, saved?:ProviderInput):ProviderInput {
  const target = destination(input);
  const apiKey = input.apiKey.trim() || (saved?.baseUrl === target.baseUrl ? saved.apiKey : '');
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw Error('请为该地址填写 API 密钥，切换地址需重新填写');
  return {...target, apiKey};
}

async function readReply(response:Response) {
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{});
    const hint:Record<number,string> = {
      400:'请检查模型名和 Chat Completions 支持情况',401:'请检查 API 密钥',
      402:'账户额度不足',403:'请检查密钥和模型权限',404:'请检查接口地址和模型名',429:'请检查额度或稍后再试',
    };
    throw Error('供应商返回 HTTP '+response.status+'，'+(hint[response.status] ?? '请稍后再试'));
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('供应商返回空响应');
  const chunks:Uint8Array[] = [];
  let size=0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size+=value.length;
      if (size>1024*1024) throw Error('供应商响应超过 1 MB');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(()=>{}); }
  const choice = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.choices?.[0];
  if (choice?.finish_reason==='length') throw Error('供应商输出被截断，请缩短材料或切换模型');
  const raw=choice?.message?.content;
  if (typeof raw!=='string' || !raw.trim()) throw Error('供应商没有返回 Chat Completions 文本');
  return raw.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'');
}

export class ProviderTutor {
  private pending?:AbortController;
  private request:typeof fetch;
  private timeout:number;
  constructor(request:typeof fetch=fetch,timeout=180000) {
    this.request=request;
    this.timeout=timeout;
  }
  stop(){ this.pending?.abort(); }
  private async complete(config:ProviderInput, messages:{role:string;content:string}[]) {
    if (this.pending) throw Error('供应商请求尚未结束');
    const {baseUrl,model,apiKey}=resolveProvider(config);
    const controller=this.pending=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(this.timeout)]);
    try {
      const response=await this.request(baseUrl+'/chat/completions',{
        method:'POST',signal,redirect:'error',credentials:'omit',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+apiKey},
        body:JSON.stringify({model,messages,stream:false}),
      });
      const reply=await readReply(response);
      signal.throwIfAborted();
      return reply;
    } catch(e) {
      if(signal.aborted) throw Error(controller.signal.aborted?'已停止生成':'供应商请求超时，请稍后重试');
      if(e instanceof SyntaxError) throw Error('供应商未返回 JSON，请检查接口地址');
      if(e instanceof Error && e.message.startsWith('供应商')) throw e;
      throw Error('供应商连接失败，请检查网络和接口地址');
    } finally { this.pending=undefined; }
  }
  async probe(config:ProviderInput) {
    const raw=await this.complete(config,[{role:'user',content:
      '独立计算三道题。1. 无向图边 (1,2),(1,3),(2,4),(3,4),(2,5)，从1按邻居升序递归 DFS，给出访问顺序和按发现顺序的父子树边。2. 真空波长600 nm，屏距2 m，双缝间距0.30 mm，空气折射率1和整套浸在折射率4/3的水中，分别求条纹间距(mm)。3. K6 无向完全图的两个指定顶点之间有多少条简单路径？只输出 JSON 对象，dfs 为整数数组，edges 为二元整数数组的数组，air、water、paths 为数值。'}]);
    let v;
    try { v=JSON.parse(raw); } catch { throw Error('供应商已响应，但未按要求返回 JSON，请检查模型'); }
    if(!v || !Array.isArray(v.dfs) || !Array.isArray(v.edges) || ![v.air,v.water,v.paths].every(Number.isFinite))
      throw Error('供应商测试返回格式不完整，请重试');
    const results=[
      JSON.stringify(v.dfs)==='[1,2,4,3,5]' && JSON.stringify(v.edges)==='[[1,2],[2,4],[4,3],[2,5]]',
      Math.abs(v.air-4)<0.001 && Math.abs(v.water-3)<0.001, v.paths===65,
    ];
    return ['DFS','双缝干涉','简单路径'].map((name,i)=>name+(results[i]?' 正确':' 未通过')).join(' · ');
  }
  async generate(config:ProviderInput,text:string,title:string,body?:LectureBody,focus='') {
    const parts=paragraphs(text);
    if(!parts.length || text.length>8000) throw Error('单节材料须在 1 到 8000 字符之间');
    const messages=tutorMessages(title,focus,parts);
    messages[0].content+=' 仅输出一个合法 JSON 对象。title、goal、explanation、example、pitfall、question、answer 均为非空字符串，数学反斜杠按 JSON 双写转义。minutes 必须是 10、15、20、25、30、40、45 之一，evidence 为从 1 开始的单个整数。不要生成链接。';
    const raw=await this.complete(config,messages);
    try { return chapter(raw,parts,title,body); }
    catch(e) {
      if(e instanceof SyntaxError) throw Error('供应商讲义 JSON 无效，请重试本节');
      throw e;
    }
  }
}
