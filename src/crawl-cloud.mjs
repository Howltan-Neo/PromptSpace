import { boundedJson, convertRenderedCapture, inspectRenderedLink, isRestricted, renderedStructure, suggestNativeSelector } from './crawl-engine.mjs';
import { hash, id, now, Problem } from './store.mjs';

const origin = 'https://api.crawl4ai.com';
const publicHosts = new Set(['example.com','news.ycombinator.com','github.com','docs.crawl4ai.com','docs.github.com',
  'developer.mozilla.org','www.w3.org','openai.com','docs.python.org','arxiv.org','huggingface.co','en.wikipedia.org']);
export const cloudTools = Object.freeze([
  {id:'scrape',platform:'网页',title:'网页正文和 HTML',input:'url',maxCredits:2},
  {id:'search',platform:'网页',title:'公开网页搜索',input:'q',maxCredits:1},
  {id:'youtube-captions',platform:'YouTube',title:'公开视频字幕',input:'video',maxCredits:3},
  {id:'x-profile',platform:'X',title:'公开作者资料',input:'username',maxCredits:1},
]);

export function captureMode(value) {
  if (value===undefined || value===null || value==='') return '';
  if (!['smart','local','cloud'].includes(value)) throw new Problem(400,'采集运行模式无效。');
  return value;
}

export function cloudTarget(input,allowed=publicHosts) {
  let url;
  try { url = new URL(input); } catch { throw new Problem(400,'请输入公开 HTTPS 链接。'); }
  if (url.protocol!=='https:' || url.username || url.password || url.port || url.search ||
      !allowed.has(url.hostname) || /(?:^|\/)(?:login|signin|oauth|admin|private|token|reset|invite)(?:[/._-]|$)/i.test(url.pathname)) {
    throw new Problem(422,'Cloud 网页采集只接受已核准来源上的公开 HTTPS 路径，不接受查询参数或登录链接。');
  }
  url.hash = '';
  return url;
}

function credits(input) {
  if (typeof input!=='number' && !(typeof input==='string' && /^\d+(?:\.\d+)?$/.test(input))) return null;
  const value = Number(input);
  return Number.isFinite(value) && value>=0 ? value : null;
}

function knownError(status) {
  if (status===401 || status===403) return new Problem(status,'Cloud 拒绝了凭证或访问权限，请核对 API 连接。');
  if (status===402) return new Problem(status,'Cloud 积分或账户用量上限不足。请查看官方控制台。');
  if (status===429) return new Problem(status,'Cloud 请求过于频繁，请稍后重试。');
  return new Problem(502,'Cloud 请求失败（HTTP '+status+'）。');
}

function toolInput(tool,value,allowed) {
  const input = String(value ?? '').trim();
  if (tool.id==='scrape') return {url:cloudTarget(input,allowed).href,format:'both',engine:'auto',proxy:'standard',timeout:15};
  if (tool.id==='search' && input.length>=2 && input.length<=240 &&
      !/(?:@|https?:|api[_ -]?key|password|token|凭证|密码)/i.test(input)) return {q:input,deep:false,rich:false};
  if (tool.id==='youtube-captions' && /^[\w-]{11}$/.test(input)) return {video:input,language:'any'};
  if (tool.id==='x-profile' && /^@?[\w]{1,15}$/.test(input)) return {username:input.replace(/^@/,'')};
  throw new Problem(400,'工具参数无效。请填写公开内容的标识。');
}

export function createCloudClient({store,vault,settings,fetchImpl=(...args)=>fetch(...args),extraHosts='',downloadImage}) {
  const allowed = new Set([...publicHosts,...extraHosts.split(',').map(x=>x.trim().toLowerCase()).filter(x=>
    /^(?:[a-z\d-]+\.)+[a-z][a-z\d-]+$/.test(x) && !/\.(?:localhost|local|lan|test|invalid|internal|example)$/.test(x))]);
  async function profile({requireEnabled=true}={}) {
    const value = await vault.read();
    if (!value || (requireEnabled && !value.enabled)) throw new Problem(409,'请先在 API 连接保存并启用自己的 Crawl4AI Cloud 密钥。');
    return value;
  }
  async function request(path,key,{signal,body,fresh}={}) {
    const deadline = AbortSignal.timeout(body ? 21000 : 4500);
    try {
      return await fetchImpl(origin+path,{method:body?'POST':'GET',redirect:'manual',
        signal:signal ? AbortSignal.any([signal,deadline]) : deadline,
        headers:{Authorization:'Bearer '+key,Accept:'application/json',...(fresh?{'Crawl4AI-Fresh':'true'}:{}),
          ...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    } catch {
      signal?.throwIfAborted();
      throw new Problem(502,'Cloud 连接失败或超时。');
    }
  }
  async function balance(signal) {
    const tested = await profile({requireEnabled:false});
    const response = await request('/v1/billing/balance',tested.apiKey,{signal});
    try {
      if (!response.ok) throw knownError(response.status);
      const value = await boundedJson(response,16000);
      return {version:tested.version,balance:credits(response.headers.get('x-c4-balance') ?? value.balance),
        allowance:credits(response.headers.get('x-c4-allowance-left') ?? value.allowance_left)};
    } catch(error) {
      await response.body?.cancel().catch(()=>{});
      throw error;
    }
  }
  async function run(toolId,input,{signal,fresh=false}={}) {
    const tool = cloudTools.find(item=>item.id===toolId);
    if (!tool) throw new Problem(400,'该 Cloud 工具暂未开放。');
    const body = toolInput(tool,input,allowed);
    const selected = await profile();
    const monthly = settings.monthlyCredits ?? 0;
    const single = settings.taskCredits ?? 0;
    const month = new Date().toISOString().slice(0,7);
    const bucket = 'capture-credit-'+month;
    const ticket = id();
    const started = Date.now();
    await store.mutate(async()=>{
      const latest = await vault.read();
      if (!latest?.enabled || latest.version!==selected.version) throw new Problem(409,'Cloud 密钥本次请求前已更改。');
      const row = await store.get('settings',bucket) ?? {id:bucket,actual:0,unsettled:0,calls:0};
      const live = row.active && started-row.active.at<60000;
      if (live || started-(row.lastAt ?? 0)<2500) throw new Problem(429,'此工作区的 Cloud 请求正在处理或过于频繁。');
      const unsettled = row.unsettled+(row.active?.limit ?? 0);
      if (tool.maxCredits>single || row.actual+unsettled+tool.maxCredits>monthly) {
        throw new Problem(429,'本次预留积分超出工作区 Cloud 预算。');
      }
      return {ops:[store.put('settings',{...row,unsettled,lastAt:started,calls:row.calls+1,
        active:{id:ticket,at:started,limit:tool.maxCredits}})]};
    });
    let official = null;
    let receipt = '';
    let requestStatus = 'unknown';
    try {
      const response = await request('/tools/'+tool.id,selected.apiKey,{signal,body,fresh});
      official = credits(response.headers.get('x-c4-cost'));
      receipt = String(response.headers.get('x-c4-request-id') ?? '').replace(/[^a-z\d_-]/gi,'').slice(0,100);
      if (!response.ok) {
        await response.body?.cancel();
        requestStatus = 'rejected';
        if ([400,401,402,403,404,422,429].includes(response.status) && official===null) official = 0;
        throw knownError(response.status);
      }
      const payload = await boundedJson(response,6*1024*1024);
      if (!payload || typeof payload!=='object' || (payload.tool && payload.tool!==tool.id)) throw new Problem(502,'Cloud 返回格式异常。');
      official ??= credits(payload.usage?.credits);
      requestStatus = 'received';
      return {payload,credits:official,receipt,cached:payload.data?.cache==='hit'};
    } finally {
      await store.mutate(async()=>{
        const row = await store.get('settings',bucket);
        if (row?.active?.id!==ticket) return {};
        const next = {...row,active:null,actual:row.actual+(official ?? 0),unsettled:row.unsettled+(official===null?tool.maxCredits:0)};
        return {ops:[store.put('settings',next),store.put('usage',{id:ticket,kind:'capture-cloud',tool:tool.id,
          cloudCredits:official,receipt,status:requestStatus,durationMs:Date.now()-started,createdAt:now()},true)]};
      });
    }
  }
  async function load(input,{signal,fresh}={}) {
    const url = cloudTarget(input,allowed);
    const output = await run('scrape',url.href,{signal,fresh});
    const data = output.payload.data;
    if (data?.ok!==true || !data.html || typeof data.final_url!=='string') throw new Problem(422,'Cloud 未返回可核对的公开正文。');
    const final = cloudTarget(data.final_url,allowed);
    if (final.origin!==url.origin) throw new Problem(422,'Cloud 网页发生跨站跳转，请提交最终链接。');
    return {data:{url:final.href,html:data.html},final,output};
  }
  async function capture(input,{signal,rule,fresh}={}) {
    const url = cloudTarget(input,allowed);
    await profile();
    const cacheId = 'capture-page-'+await hash(JSON.stringify([url.href,rule ?? null]));
    const existing = fresh ? null : await store.get('settings',cacheId);
    if (existing?.expiresAt>Date.now() && existing.result?.text) {
      return {...existing.result,cloudCredits:0,cloudRequestId:'',captureCached:true};
    }
    const {data,final,output} = await load(url.href,{signal,fresh});
    const result = await convertRenderedCapture(data,final,rule,{downloadImage,signal});
    const nativeSelector = !rule && final.pathname!=='/' ? suggestNativeSelector(data.html) : '';
    const captured = {...result,url:url.href,finalUrl:final.href,captureEngine:'Crawl4AI Cloud',cloudCredits:output.credits,
      ...(nativeSelector ? {nativeSelector} : {}),
      cloudRequestId:output.receipt};
    if (!captured.media.length && JSON.stringify(captured).length<220000) {
      await store.mutate(async()=>{
        const old = (await store.all('settings')).filter(item=>item.id!==cacheId && item.id.startsWith('capture-page-'))
          .sort((a,b)=>b.expiresAt-a.expiresAt);
        return {ops:[store.put('settings',{id:cacheId,expiresAt:Date.now()+20*60000,result:captured}),
          ...old.filter((item,index)=>index>=23 || item.expiresAt<=Date.now()).map(item=>store.remove('settings',item.id))]};
      });
    }
    return captured;
  }
  async function trial(input,{signal}={}) {
    const {data,final,output} = await load(input,{signal});
    await convertRenderedCapture(data,final);
    return {structure:renderedStructure(data.html),capture:rule=>convertRenderedCapture(data,final,rule,{downloadImage,signal}),
      credits:output.credits,receipt:output.receipt};
  }
  async function inspectLink(input,{signal}={}) {
    const {data,final} = await load(input,{signal});
    return inspectRenderedLink(data,final);
  }
  return {balance,run,capture,trial,inspectLink};
}

export function routeCloudCapture(local,cloud,settings) {
  return async (url,options={})=>{
    if (options.noCloud) {
      if (!local) throw new Problem(422,'当前运行环境没有本地采集器。');
      return local(url,{...options,mode:'local'});
    }
    const mode = options.mode || settings.mode || 'local';
    if (options.rule?.engine==='crawl4ai' && local) return local(url,options);
    if (mode==='cloud' || (options.rule?.engine==='cloud' && mode!=='smart')) return cloud.capture(url,options);
    let result;
    try {
      if (!local) throw new Problem(422,'当前运行环境没有本地采集器。');
      result = await local(url,options);
    } catch (error) {
      if (!settings.cloudFallback || options.deferCloud || options.signal?.aborted || isRestricted(error)) throw error;
      return cloud.capture(url,options);
    }
    if (mode==='smart' && settings.cloudFallback && !options.rule && !result.contentBlocks?.length &&
        !result.text?.trim() && !isRestricted({message:result.completeness})) return cloud.capture(url,options);
    return result;
  };
}
