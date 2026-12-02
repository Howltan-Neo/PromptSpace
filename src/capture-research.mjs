import { runNativeCaptureTool } from './native-capture-tools.mjs';
import { Problem } from './store.mjs';

function normalizedLink(input) {
  let url;
  try { url = new URL(input); } catch { throw new Problem(400,'请输入公开 HTTPS 链接。'); }
  if (url.protocol!=='https:' || url.username || url.password || url.port || url.search ||
      /%(?:2f|5c)/i.test(url.pathname) || /(?:^|\/)(?:login|signin|oauth|admin|private|reset)(?:[/._-]|$)/i.test(url.pathname)) {
    throw new Problem(400,'多页采集只处理公开 HTTPS 路径。');
  }
  url.hash = '';
  return url;
}

export async function exploreCaptureScope(input,{capture,signal,keyword='',depth=1,limit=6}={}) {
  if (!capture || !Number.isInteger(depth) || depth<1 || depth>2 || !Number.isInteger(limit) || limit<1 || limit>8) {
    throw new Problem(400,'最多检查两层、八个公开页面。');
  }
  const start = normalizedLink(input);
  const directory = start.pathname.endsWith('/') ? start.pathname : start.pathname.slice(0,start.pathname.lastIndexOf('/')+1);
  const timeout = AbortSignal.timeout(16000);
  const stop = signal ? AbortSignal.any([signal,timeout]) : timeout;
  const terms = keyword.toLowerCase().split(/\s+/).filter(Boolean).slice(0,5);
  const queue = [{url:start.href,depth:0}];
  const seen = new Set([start.href]);
  const discovered = new Map();
  const pages = [];
  let attempts = 0;
  while (queue.length && attempts<limit && !stop.aborted) {
    const current = queue.shift();
    attempts++;
    try {
      const result = await capture(current.url,{signal:stop,noCloud:true,mode:'local',scope:{origin:start.origin,directory}});
      if (result.finalUrl || result.canonicalUrl) {
        const final = normalizedLink(result.finalUrl || result.canonicalUrl);
        if (final.origin!==start.origin || !final.pathname.startsWith(directory)) throw new Error('页面跳转超出范围');
      }
      pages.push({url:current.url,level:current.depth,title:result.title,ok:true});
      if (current.depth>=depth) continue;
      for (const raw of result.relatedLinks ?? []) {
        let next;
        try { next = normalizedLink(raw); } catch { continue; }
        if (next.origin!==start.origin || !next.pathname.startsWith(directory) || seen.has(next.href) ||
            !terms.every(term=>next.pathname.toLowerCase().includes(term))) continue;
        if (discovered.size>=limit) break;
        seen.add(next.href);
        discovered.set(next.href,current.depth+1);
        if (current.depth+1<depth) queue.push({url:next.href,depth:current.depth+1});
      }
    } catch (error) {
      signal?.throwIfAborted();
      pages.push({url:current.url,level:current.depth,ok:false,reason:stop.aborted?'达到任务时限':String(error.message).slice(0,180)});
    }
  }
  return {source:start.href,directory,links:[...discovered.keys()],pages,attempts,partial:stop.aborted || pages.some(page=>!page.ok)};
}

export async function findResearchSources(query,{signal,tool=runNativeCaptureTool}={}) {
  const feeds = await Promise.allSettled([
    tool('github-search',query,{signal}),
    tool('hacker-news',query,{signal}),
  ]);
  signal?.throwIfAborted();
  const found = feeds.flatMap((feed,index)=>feed.status==='fulfilled' ? (feed.value.entries ?? []).slice(0,4).flatMap(item=>{
    let url;
    try { url=new URL(item.url); } catch { return []; }
    const fromGitHub = index===0;
    if (url.protocol!=='https:' || url.port || url.username || url.password ||
        (fromGitHub ? url.hostname!=='github.com' : url.hostname!=='news.ycombinator.com')) return [];
    return [{title:item.title,url:url.href,snippet:item.description ?? '',platform:fromGitHub?'GitHub':'Hacker News',
      ...(Number.isFinite(item.stars)?{stars:item.stars}:{})}];
  }):[]);
  const repository = found.find(item=>item.platform==='GitHub');
  if (repository) {
    try {
      const readme = await tool('github-readme',repository.url,{signal});
      repository.excerpt = readme.text?.slice(0,1800);
    } catch { signal?.throwIfAborted(); }
  }
  return found;
}
