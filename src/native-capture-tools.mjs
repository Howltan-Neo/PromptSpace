import { DOMParser } from 'linkedom/worker';
import { boundedJson } from './crawl-engine.mjs';
import { capturePlatform } from './platform-capture.mjs';
import { captureGitHub } from './pipeline.mjs';
import { Problem } from './store.mjs';

export const nativeTools = Object.freeze([
  {id:'wechat',platform:'微信',title:'公众号文章',input:'微信公众号文章 URL'},
  {id:'xiaohongshu',platform:'小红书',title:'公开笔记',input:'公开笔记或短链'},
  {id:'x',platform:'X',title:'公开帖子',input:'帖子 URL'},
  {id:'github-readme',platform:'GitHub',title:'README 和代码块',input:'公开仓库 URL'},
  {id:'github-repo',platform:'GitHub',title:'仓库信息、版本和议题',input:'公开仓库 URL'},
  {id:'github-search',platform:'GitHub',title:'搜索公开仓库',input:'公开搜索关键词'},
  {id:'zhihu',platform:'知乎',title:'专栏、问题和答案',input:'公开页面 URL'},
  {id:'arxiv',platform:'arXiv',title:'论文元数据和摘要',input:'论文 URL 或 arXiv 编号'},
  {id:'huggingface',platform:'Hugging Face',title:'模型和数据集资料',input:'公开模型或数据集 URL'},
  {id:'rss',platform:'RSS / Atom',title:'公开订阅源',input:'公开订阅 URL'},
  {id:'hacker-news',platform:'Hacker News',title:'搜索公开技术讨论',input:'公开搜索关键词'},
]);

const feedHosts = new Set(['hnrss.org','github.blog','blog.mozilla.org','nodejs.org','www.w3.org','planetpython.org',
  'www.rust-lang.org','blog.rust-lang.org','openai.com','dev.to']);
const clean = (value,max=1000)=>typeof value==='string' ? value.trim().slice(0,max) : '';

function publicUrl(input) {
  try {
    const url = new URL(input);
    if (url.protocol!=='https:' || url.username || url.password || url.port) throw new Error();
    return url;
  } catch { throw new Problem(400,'请输入公开 HTTPS 链接。'); }
}

async function response(url,{signal,fetchImpl,format='json',optional=false}={}) {
  const deadline = AbortSignal.timeout(6500);
  let result;
  try {
    result = await fetchImpl(url,{method:'GET',redirect:'manual',signal:signal ? AbortSignal.any([signal,deadline]) : deadline,
      headers:{Accept:format==='json'?'application/json':'application/atom+xml,application/rss+xml,application/xml,text/xml'}});
  } catch {
    signal?.throwIfAborted();
    throw new Problem(502,'公开来源连接失败、超时或发生未允许的跳转。');
  }
  if (!result.ok) {
    await result.body?.cancel();
    if (optional && result.status===404) return null;
    if (result.status===403) {
      const quota = result.headers.get('x-ratelimit-remaining');
      throw new Problem(403,quota==='0' ? '公开来源的当前请求额度已用完。' : '公开来源拒绝访问（HTTP 403）。');
    }
    throw new Problem(result.status===429?429:422,'公开来源返回 HTTP '+result.status+'。');
  }
  if (format==='json') return boundedJson(result,1024*1024);
  const reader = result.body?.getReader();
  if (!reader) throw new Problem(422,'订阅源没有返回正文。');
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size>1024*1024) { await reader.cancel();throw new Problem(413,'订阅源超出大小上限。'); }
    text += decoder.decode(value,{stream:true});
  }
  text += decoder.decode();
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Problem(422,'订阅源含不受支持的 XML 声明。');
  return new DOMParser().parseFromString(text,'application/xml');
}

function repoPath(input) {
  const url = publicUrl(input);
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.hostname!=='github.com' || parts.length!==2 || parts.some(part=>!/^[a-z\d_-][\w.-]{0,99}$/i.test(part))) {
    throw new Problem(400,'请输入 GitHub 公开仓库首页。');
  }
  return parts.map(encodeURIComponent).join('/');
}

function feedEntries(xml,source) {
  const value = (node,selector)=>clean(node.querySelector(selector)?.textContent,1200);
  return [...xml.querySelectorAll('entry,item')].slice(0,12).map(node=>{
    const link = [...node.querySelectorAll('link')].find(link=>!link.getAttribute('rel') || link.getAttribute('rel')==='alternate');
    let url = '';
    const linkValue = link?.getAttribute('href') || link?.textContent?.trim();
    if (linkValue) {
      try { url = publicUrl(new URL(linkValue,source).href).href; } catch {}
    }
    return {title:value(node,'title'),url,date:value(node,'published,pubDate,updated'),summary:value(node,'summary,description')};
  }).filter(item=>item.title);
}

export async function runNativeCaptureTool(toolId,input,{signal,capture,fetchImpl=(...args)=>fetch(...args)}={}) {
  const get = (url,options)=>response(url,{signal,fetchImpl,...options});
  if (toolId==='github-readme') {
    const source = 'https://github.com/'+repoPath(input);
    let readme;
    try {
      readme = await captureGitHub(source,{signal,fetchImpl:async (url,options)=>{
        const result = await fetchImpl(url,{...options,method:'GET',redirect:'manual'});
        if (result.status===403) {
          const limited = result.headers.get('x-ratelimit-remaining')==='0';
          await result.body?.cancel();
          throw new Problem(403,limited?'GitHub 公开 API 的当前请求额度已用完。':'GitHub 拒绝读取 README（HTTP 403）。');
        }
        return result;
      }});
    } catch(error) {
      if (error instanceof Problem || signal?.aborted) throw error;
      throw new Problem(422,'GitHub 未返回可读取的公开 README。');
    }
    return {title:readme.title,source,text:readme.text.slice(0,24000)};
  }
  if (toolId==='github-repo') {
    const repo = repoPath(input);
    const base = 'https://api.github.com/repos/'+repo;
    const meta = await get(base);
    if (meta.private!==false || !meta.full_name) throw new Problem(422,'该仓库未返回公开资料。');
    const [released,listed] = await Promise.allSettled([get(base+'/releases/latest',{optional:true}),get(base+'/issues?state=open&per_page=5')]);
    signal?.throwIfAborted();
    const release = released.status==='fulfilled' ? released.value : null;
    const issues = listed.status==='fulfilled' ? listed.value : null;
    const missing = [released.status==='rejected'?'最新版本':'',listed.status==='rejected'?'公开议题':''].filter(Boolean);
    return {title:clean(meta.full_name),source:'https://github.com/'+repo,description:clean(meta.description),
      stars:meta.stargazers_count,forks:meta.forks_count,language:clean(meta.language),license:clean(meta.license?.spdx_id),
      updatedAt:clean(meta.updated_at),documentation:clean(meta.homepage),defaultBranch:clean(meta.default_branch),missing,
      release:release ? {tag:clean(release.tag_name),url:clean(release.html_url),notes:clean(release.body,4000)} : null,
      issues:Array.isArray(issues)?issues.filter(item=>!item.pull_request).slice(0,5)
        .map(item=>({title:clean(item.title),url:clean(item.html_url),comments:item.comments})):[]};
  }
  if (toolId==='github-search') {
    const query = clean(input,120);
    if (query.length<2 || !/^[\p{L}\p{N} .+#_-]+$/u.test(query)) throw new Problem(400,'请输入公开项目关键词。');
    const params = new URLSearchParams({q:query+' fork:false',sort:'stars',per_page:'6'});
    const data = await get('https://api.github.com/search/repositories?'+params);
    return {title:'GitHub 公开仓库',source:'https://github.com/',
      entries:(Array.isArray(data.items)?data.items:[]).filter(item=>item.private===false && /^[\w.-]+\/[\w.-]+$/.test(item.full_name)).slice(0,6)
        .map(item=>({title:item.full_name,url:'https://github.com/'+item.full_name,description:clean(item.description),stars:item.stargazers_count,
          updatedAt:clean(item.updated_at),license:clean(item.license?.spdx_id)}))};
  }
  if (toolId==='arxiv') {
    const candidate = String(input).trim().replace(/^https:\/\/arxiv\.org\/abs\//i,'');
    if (!/^(?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?$/i.test(candidate)) throw new Problem(400,'请输入有效的 arXiv 论文编号或摘要页。');
    const xml = await get('https://export.arxiv.org/api/query?id_list='+encodeURIComponent(candidate),{format:'xml'});
    const paper = xml.querySelector('entry');
    if (!paper || paper.querySelector('id')?.textContent.includes('/api/errors')) throw new Problem(404,'未找到该 arXiv 论文。');
    const source = 'https://arxiv.org/abs/'+candidate;
    return {title:clean(paper.querySelector('title')?.textContent),source,abstract:clean(paper.querySelector('summary')?.textContent,8000),
      authors:[...paper.querySelectorAll('author name')].slice(0,40).map(node=>clean(node.textContent,200)),
      publishedAt:clean(paper.querySelector('published')?.textContent),updatedAt:clean(paper.querySelector('updated')?.textContent),
      tags:[...paper.querySelectorAll('category')].map(node=>clean(node.getAttribute('term'),60)).slice(0,20)};
  }
  if (toolId==='huggingface') {
    const url = publicUrl(input);
    const raw = /^\/(datasets\/)?([\w.-]+)\/([\w.-]+)\/?$/.exec(url.pathname);
    if (url.hostname!=='huggingface.co' || !raw) throw new Problem(400,'请输入 Hugging Face 的公开模型或数据集主页。');
    const project = encodeURIComponent(raw[2])+'/'+encodeURIComponent(raw[3]);
    const item = await get('https://huggingface.co/api/'+(raw[1]?'datasets':'models')+'/'+project);
    if (item.private!==false || item.gated && item.gated!=='false') throw new Problem(422,'项目需要授权或未公开。');
    return {title:clean(item.id),source:'https://huggingface.co/'+(raw[1]??'')+project,
      downloads:item.downloads,likes:item.likes,license:clean(item.cardData?.license),
      updatedAt:clean(item.lastModified),task:clean(item.pipeline_tag),tags:Array.isArray(item.tags)?item.tags.slice(0,30).map(value=>clean(value,100)):[]};
  }
  if (toolId==='rss') {
    const url = publicUrl(input);
    if (!feedHosts.has(url.hostname) || url.search || /(?:^|\/)(?:login|admin|private|oauth)(?:\/|$)/i.test(url.pathname)) {
      throw new Problem(422,'订阅源需位于当前允许的公开域名。');
    }
    const xml = await get(url.href,{format:'xml'});
    const entries = feedEntries(xml,url.href);
    if (!entries.length) throw new Problem(422,'该网址没有返回可读的 RSS 或 Atom 条目。');
    return {title:clean(xml.querySelector('channel > title,feed > title')?.textContent),source:url.href,entries};
  }
  if (toolId==='hacker-news') {
    const query = clean(input,150);
    if (query.length<2) throw new Problem(400,'请输入至少两个字符的公开查询。');
    const found = await get('https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=8&query='+encodeURIComponent(query));
    return {title:'Hacker News 公开讨论',source:'https://news.ycombinator.com/',
      entries:(Array.isArray(found.hits)?found.hits:[]).filter(item=>/^\d+$/.test(item.objectID)).slice(0,8)
        .map(item=>({title:clean(item.title),url:'https://news.ycombinator.com/item?id='+item.objectID,points:item.points,date:clean(item.created_at)}))};
  }
  const url = publicUrl(input);
  const expected = capturePlatform(url) || (url.hostname==='xhslink.com'?'xiaohongshu':'');
  if (!capture || !['wechat','xiaohongshu','x','zhihu'].includes(toolId) || toolId!==expected) {
    throw new Problem(422,'此链接与所选独立工具不匹配。');
  }
  const result = await capture(url.href,{signal});
  return {title:result.title,source:url.href,text:result.text.slice(0,24000),completeness:result.completeness,
    mediaCount:result.media?.length ?? 0};
}
