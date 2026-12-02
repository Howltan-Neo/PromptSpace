import { id, now, hash, Problem } from './store.mjs';
import { audit, object, requireRow, str, strings } from './domain.mjs';
import { sourceUrl } from './source-url.mjs';
import { capturePlatform } from './platform-capture.mjs';

export const websiteCategories = ['免费资源','常用工具','组件与模板','开发文档','参考网站'];

export function websiteEvidenceTitle(value,metadata) {
  const url = new URL(value);
  const title = String(metadata.title || '').trim();
  if (url.pathname==='/' && metadata.siteName && metadata.siteName.length<=80) return metadata.siteName;
  const brand = url.hostname.replace(/^www\./,'').split('.')[0];
  const primary = title.match(/^(.{2,65}?)\s*[:：—–|｜]\s+(.{24,})$/u)?.[1];
  if (url.pathname==='/' && brand.length>=3 && primary?.toLowerCase().split(/\W+/).includes(brand)) return primary;
  if (url.pathname==='/' && brand.length>=3 && title.toLowerCase().startsWith(brand) && /^(?:\s*[:：|｜—–-]|[^\u0000-\u007F\s])/u.test(title.slice(brand.length))) {
    return title.slice(0,brand.length);
  }
  return title;
}

export function websiteEvidence(value,metadata) {
  const title=websiteEvidenceTitle(value,metadata);
  const suffix=metadata.title?.startsWith(title) ? metadata.title.slice(title.length).match(/^\s*[:：—–|｜]\s+(.{24,})$/u)?.[1] : '';
  return {...metadata,title,description:metadata.description || suffix?.slice(0,400) || ''};
}

const purposeSignals = [
  ['开发文档','Web 标准',/web standards?|web specifications?|world wide web consortium|\bW3C\b|网络标准|网页标准/i],
  ['开发文档','技术文档',/documentation|developer guide|language reference|API reference|开发文档|技术文档|(?:^|[. /])docs?(?:[. /]|$)/i],
  ['组件与模板','前端组件',/ui components?|components? library|frontend (?:toolkit|framework)|front-end framework|组件库|前端框架|\bui kit\b/i],
  ['组件与模板','网站模板',/website templates?|site templates?|html\d? templates?|responsive templates?|网站模板|页面模板|模板库/i],
  ['常用工具','在线绘图',/在线绘图|流程图|思维导图|whiteboard|diagramming|flowcharts?|mind maps?|sketching tool/i],
  ['常用工具','图片压缩',/图片压缩|(?:compress|smaller|shrink).{0,42}(?:images?|png|webp)|image compress|\b(?:squoosh|tinypng)\b/i],
  ['常用工具','正则测试',/正则表达式|regular expressions?|\b(?:regex101|regex tester)\b/i],
  ['常用工具','网络测速',/测速(?:网站|工具|服务)|网络测速|speed\s*test/i],
  ['免费资源','摄影素材',/\b(?:unsplash|pexels|pixabay)\b|free (?:stock )?(?:photos?|images?)|摄影素材|免费图片/i],
  ['免费资源','字体',/\bgoogle fonts\b|fonts\.google\.com|open[- ]source fonts|free fonts|免费字体|开源字体/i],
  ['免费资源','开放媒体',/\b(?:openverse|svgrepo|lucide|iconify)\b|open[- ]?source assets|openly licensed|free (?:resources|assets|icons)|开放媒体|免费资源|图标素材/i],
  ['免费资源','数字档案',/internet archive|digital librar(?:y|ies)|web archive|数字档案|数字图书馆/i],
  ['常用工具','在线工具',/在线工具|工具箱|转换器|生成器|converter|generator|playground|\b(?:codepen|excalidraw)\b/i],
  ['参考网站','百科',/encyclopa?edia|wikipedia|百科/i],
  ['参考网站','航天',/\bnasa\b|space exploration|航天/i],
  ['参考网站','新闻',/\breuters\b|news agency|latest news|新闻机构|即时新闻/i],
  ['参考网站','天气',/weather forecasts?|national weather service|weather\.gov|天气预报|气象服务/i],
];

export function websitePurpose(value,metadata={}) {
  const url = new URL(sourceUrl(value).canonical);
  const identity = [metadata.siteName,metadata.title,url.hostname,url.pathname].filter(Boolean).join(' ');
  const description = String(metadata.description || '');
  const hits = purposeSignals.filter(([, , pattern])=>pattern.test(identity) || pattern.test(description));
  const docsDirectory = /(?:^docs?\.|^developer\.)/i.test(url.hostname) || /(?:^|\/)docs?(?:\/|$)/i.test(url.pathname);
  const strong = hits.find(([, , pattern])=>pattern.test(identity));
  const category = docsDirectory ? '开发文档' : (strong ?? hits[0])?.[0] ?? '参考网站';
  return {category,tags:[...new Set(hits.filter(rule=>rule[0]===category).map(rule=>rule[1]))].slice(0,5)};
}
const systemNames = /^(?:home|search|explore|settings|login|signup|logout|messages|notifications|topics|trending|marketplace|features|sponsors|about|i|status|intent|privacy|tos)$/i;

export function linkProfile(value) {
  const entry = sourceUrl(value);
  const url = new URL(entry.canonical);
  const host = url.hostname.replace(/^(?:www\.|m\.|mobile\.)/,'');
  const path = url.pathname.replace(/\/$/,'');
  const first = path.slice(1);
  let platform = host;
  let accountPath = '';
  if (host === 'x.com' || host === 'twitter.com') {
    if (/^[a-z0-9_]{1,15}$/i.test(first) && !systemNames.test(first)) {
      platform = 'X';
      url.hostname = 'x.com';
      accountPath = path.toLowerCase();
    }
  } else if (host === 'github.com' && /^[a-z\d][a-z\d-]{0,38}$/i.test(first) && !systemNames.test(first)) {
    platform = 'GitHub';
    accountPath = path.toLowerCase();
  } else if (host === 'xiaohongshu.com' && /^\/user\/profile\/[a-z\d]+$/i.test(path)) {
    platform = '小红书';
    accountPath = path;
  } else if (host === 'douyin.com' && /^\/user\/[\w-]+$/.test(path)) {
    platform = '抖音';
    accountPath = path;
  } else if (host === 'space.bilibili.com' && /^\/\d+$/.test(path)) {
    platform = '哔哩哔哩';
    accountPath = path;
  } else if (host === 'bilibili.com' && /^\/@[^/]+$/.test(path)) {
    platform = '哔哩哔哩';
    accountPath = path;
  } else if (host === 'youtube.com' && /^\/(?:@[^/]+|channel\/[\w-]+)$/i.test(path)) {
    platform = 'YouTube';
    accountPath = path.startsWith('/@') ? path.toLowerCase() : path;
  } else if (host === 'zhihu.com' && /^\/people\/[\w.-]+$/i.test(path)) {
    platform = '知乎';
    accountPath = path.toLowerCase();
  } else if (host === 'mp.weixin.qq.com' && path === '/mp/profile_ext' && url.searchParams.get('__biz')) {
    platform = '微信';
    url.search = new URLSearchParams({action:'home', __biz:url.searchParams.get('__biz')}).toString();
    return {url:entry.original,canonical:url.href,platform,known:true};
  }
  if (accountPath && !url.port) {
    url.protocol = 'https:';
    url.hostname = url.hostname === 'x.com' ? 'x.com' : host;
    url.pathname = accountPath;
    url.search = '';
    return {url:entry.original,canonical:url.href,platform,known:true};
  }
  return {url:entry.original,canonical:entry.canonical,platform,known:false};
}

function publicProfile(value) {
  try {
    const profile = linkProfile(value);
    return profile.known ? profile : null;
  } catch { return null; }
}

export function articleAuthorProfile(source) {
  const explicit = source.authorUrl && publicProfile(source.authorUrl);
  if (explicit) return explicit;
  if (!source.url || !source.author) return null;
  const url = new URL(source.url);
  if (url.hostname === 'mp.weixin.qq.com' && url.pathname === '/s' && url.searchParams.get('__biz')) {
    const profile = new URL('/mp/profile_ext',url.origin);
    profile.search = new URLSearchParams({action:'home', __biz:url.searchParams.get('__biz')}).toString();
    profile.hash = 'wechat_redirect';
    return publicProfile(profile.href);
  }
  if (/^(?:www\.|mobile\.)?(?:x\.com|twitter\.com)$/i.test(url.hostname) && /^\/[\w]+\/status\/\d+/.test(url.pathname)) {
    return publicProfile(url.origin + '/' + url.pathname.split('/')[1]);
  }
  return null;
}

export function classifyLink(value, metadata = {}) {
  const entry = sourceUrl(value);
  const url = new URL(entry.canonical);
  const host = url.hostname.replace(/^www\./,'');
  const path = url.pathname;
  const landing = path==='/' || /\/(?:home|homepage|index(?:\.html?)?|main[_-]page)\/?$/i.test(path) ||
    /^\/docs(?:\/(?:stable|latest|main|[\d.]+))?\/?$/i.test(path);
  if (linkProfile(value).known || metadata.pageType === 'profile') return {kind:'author'};
  if ((host === 'mp.weixin.qq.com' && /^\/s(?:\/|$)/.test(path)) ||
    (host === 'xiaohongshu.com' && /^\/(?:explore|discovery\/item)\//.test(path)) || host === 'xhslink.com' ||
    capturePlatform(url) ||
    (host==='developer.mozilla.org' && /^\/[a-z-]+\/docs\/(?:glossary|learn_web_development|web)\/.+/i.test(path)) ||
    (host==='docs.crawl4ai.com' && /^\/(?:core|advanced|api)\/[^/]+/i.test(path)) ||
    (host === 'douyin.com' && /^\/(?:video|note)\//.test(path)) ||
    (!landing && /^(?:article|newsarticle|blogposting|techarticle)$/.test(metadata.pageType)) ||
    /\/(?:article|articles|blog|posts?|news|p)\/[^/]+\/?$/i.test(path)) return {kind:'article'};
  return {kind:'website',category:websitePurpose(value,metadata).category};
}

export async function inspectLink(value, inspect, signal, options = {}) {
  const type = classifyLink(value);
  if (!inspect || (type.kind==='article' && !options.readKnownArticles)) return {...type,metadata:{}};
  let metadata = {};
  try { metadata = await inspect(value,{...options,signal}); }
  catch { signal?.throwIfAborted(); }
  return {...classifyLink(value,metadata),metadata};
}

export async function saveWebsite(store, input, metadata = {}, {enrich=false,expected} = {}) {
  object(input);
  const entry = sourceUrl(input.url);
  const key = 'website-' + await hash(entry.canonical);
  return store.mutate(async ()=>{
    const current = await store.get('saved_links',key);
    if (expected && JSON.stringify(current)!==JSON.stringify(expected)) throw new Problem(409,'收藏已变更，请刷新后再试。');
    const hostname = new URL(entry.canonical).hostname;
    const isDomain = value=>[hostname,hostname.replace(/^www\./,'')].includes(value.toLowerCase());
    const placeholder = current && !current.description && isDomain(current.title);
    const refresh = enrich && (!current || placeholder || current.needsName || current.needsDetails);
    const category = (current && enrich && !refresh ? current.category : str(input.category,60,'分类')) ||
      current?.category || classifyLink(entry.original,metadata).category || '参考网站';
    if (!websiteCategories.includes(category)) throw new Problem(400,'请选择网站用途。');
    const title = str(input.title,180,'网址名称') || (refresh && !current?.needsDetails ? metadata.title?.slice(0,180) : '') ||
      current?.title || metadata.title?.slice(0,180) || hostname;
    const description = input.description === undefined || (!current && !input.description)
      ? current?.description || metadata.description?.slice(0,400) || ''
      : str(input.description,400,'网站简介');
    const replaceDefaultTags = refresh && (current?.tags ?? []).every(tag=>tag===current?.category);
    const inferredTags = metadata.tags?.length ? metadata.tags : websitePurpose(entry.original,metadata).tags;
    const autoTags = replaceDefaultTags ? (inferredTags.length ? inferredTags : [category]) : current?.tags ?? [category];
    const tags = input.tags === undefined ? autoTags : strings(input.tags,24,60);
    const record = {id:key,kind:'website',url:entry.original,canonical:entry.canonical,title,category,description,tags,
      ...(enrich && isDomain(title) ? {needsName:true} : {}),
      ...(enrich && !isDomain(title) && !description && (refresh || current?.needsDetails) ? {needsDetails:true} : {}),
      createdAt:current?.createdAt ?? now(),updatedAt:now()};
    return {value:record,ops:[store.put('saved_links',record),audit(store,'website.save',key)]};
  });
}

export async function completedWebsiteBookmark(store,value) {
  const entry=sourceUrl(value);
  const current=await store.get('saved_links','website-'+await hash(entry.canonical));
  return current?.kind==='website' && current.description && !current.needsName && !current.needsDetails ? current : null;
}

export function fallbackAuthorName(profile) {
  return new URL(profile.canonical).pathname.split('/').filter(Boolean).at(-1) || profile.platform;
}

export function authorNeedsName(author) {
  if (author.nameVerified || author.nameEdited) return false;
  const [profile]=author.profiles;
  return Boolean(profile && (author.needsName || /的个人空间\s*[-–—|_]|\s[-–—|]\s(?:小红书|YouTube|知乎)$/i.test(author.name) ||
    (!author.description && author.name.toLowerCase()===fallbackAuthorName(profile).toLowerCase())));
}

export function publicAvatar(value) {
  try {
    const url = new URL(value);
    if (url.protocol==='https:' && !url.port && !url.username && !url.password && url.href.length<=2048 &&
        ['sns-avatar-qc.xhscdn.com','avatars.githubusercontent.com','pbs.twimg.com','yt3.googleusercontent.com','yt3.ggpht.com',
          'i0.hdslb.com','i1.hdslb.com','i2.hdslb.com','pic1.zhimg.com','pic2.zhimg.com','pic3.zhimg.com','pic4.zhimg.com','picx.zhimg.com'].includes(url.hostname)) return url.href;
  } catch {}
  return '';
}

export async function followAuthor(store, input, inspect, signal, automatic = false, expected) {
  object(input);
  const sourceId = str(input.sourceId,100,'作者来源');
  const source = sourceId ? await requireRow(store,'sources',sourceId) : null;
  const sourceProfile = source && articleAuthorProfile(source);
  const explicit = strings(input.urls,12,2048).map(linkProfile);
  const known = [...explicit, ...(sourceProfile ? [sourceProfile] : [])];
  const suppliedName = str(input.name,160,'作者名称');
  let name = suppliedName || source?.author || '';
  let nameVerified = false;
  let avatarUrl = '';
  const suppliedDescription = str(input.description,400,'作者简介');
  let description = '';
  const verified = new Map(known.map(profile=>[profile.canonical,profile]));
  for (const profile of known.slice(0,3)) {
    if (!inspect || input.replaceProfiles === true) break;
    let metadata;
    try { metadata = await inspect(profile.url,{signal}); }
    catch { signal?.throwIfAborted(); continue; }
    name ||= metadata.author || metadata.title?.slice(0,160) || '';
    if (metadata.authorVerified && name===metadata.author) nameVerified = true;
    avatarUrl ||= publicAvatar(metadata.avatarUrl);
    description ||= metadata.description?.slice(0,400) || '';
    for (const link of (metadata.authorProfiles ?? []).slice(0,12)) {
      const related = publicProfile(link);
      if (related && verified.size < 24) verified.set(related.canonical,related);
    }
  }
  if (inspect && input.discover === true) {
    const handle = known.map(profile=>new URL(profile.canonical)).find(url=>
      ['github.com','x.com','youtube.com'].includes(url.hostname) && /^\/@?[a-z0-9_-]{1,39}$/i.test(url.pathname))
      ?.pathname.replace(/^\/@?/,'');
    if (handle) {
      const urls = ['https://github.com/','https://x.com/','https://www.youtube.com/@'].map(prefix=>prefix+handle);
      const anchors = new Set(verified.keys());
      await Promise.all(urls.map(async url=>{
        const candidate = publicProfile(url);
        if (!candidate || anchors.has(candidate.canonical)) return;
        try {
          const metadata = await inspect(candidate.url,{signal});
          if ((metadata.authorProfiles ?? []).some(link=>anchors.has(publicProfile(link)?.canonical)) && verified.size<24) {
            verified.set(candidate.canonical,candidate);
          }
        } catch { signal?.throwIfAborted(); }
      }));
    }
  }
  const needsName = !name && known.length>0;
  if (needsName) name = fallbackAuthorName(known[0]);
  name = str(name?.slice(0,160),160,'作者名称',{required:true});
  const requested = str(input.id,100,'作者标识');
  const stableId = 'author-' + await hash(known[0]?.canonical || sourceId || id());
  return store.mutate(async ()=>{
    const authors = (await store.all('saved_links')).filter(item=>item.kind==='author');
    const linked = authors.filter(item=>item.profiles.some(profile=>verified.has(profile.canonical)) || (sourceId && item.sourceIds.includes(sourceId)));
    const current = requested ? await requireRow(store,'saved_links',requested) : linked[0];
    if (expected && JSON.stringify(current)!==JSON.stringify(expected)) throw new Problem(409,'关注记录已变更，请刷新后再试。');
    if ((current && current.kind!=='author') || linked.some(item=>item.id!==current?.id)) {
      throw new Problem(409,'部分主页已关联到另一位关注作者，请核对主页归属。');
    }
    if (!current && !source && !verified.size) throw new Problem(400,'请至少提供一个作者主页。');
    if (automatic && current) return {value:current};
    const profiles = new Map((input.replaceProfiles === true ? [] : current?.profiles ?? []).map(profile=>[profile.canonical,profile]));
    for (const profile of verified.values()) profiles.set(profile.canonical,profile);
    if (profiles.size > 24) throw new Problem(400,'每位作者最多保存 24 个主页。');
    const keepName = current && !suppliedName && (!authorNeedsName(current) || needsName);
    const confirmedName = keepName ? current.name : name;
    const biography = suppliedDescription || current?.description || description;
    const portrait = avatarUrl || current?.avatarUrl;
    const record = {id:current?.id ?? stableId,kind:'author',name:confirmedName,profiles:[...profiles.values()],
      ...(biography ? {description:biography} : {}),
      ...((keepName ? current.needsName : needsName) ? {needsName:true} : {}),
      ...((nameVerified && confirmedName===name) || (current?.nameVerified && current.name===confirmedName) ? {nameVerified:true} : {}),
      ...((input.replaceProfiles===true && suppliedName) || (current?.nameEdited && current.name===confirmedName) ? {nameEdited:true} : {}),
      ...(portrait ? {avatarUrl:portrait} : {}),
      sourceIds:[...new Set([...(current?.sourceIds ?? []),...(sourceId ? [sourceId] : [])])],
      createdAt:current?.createdAt ?? now(),updatedAt:now()};
    return {value:record,ops:[store.put('saved_links',record),audit(store,'author.follow',record.id)]};
  });
}

export async function deleteSavedLink(store, key, kind) {
  return store.mutate(async ()=>{
    const current = await requireRow(store,'saved_links',key);
    if (current.kind !== kind) throw new Problem(404,'找不到该记录。');
    const operation = kind === 'author' ? store.put('saved_links',{...current,unfollowed:true,updatedAt:now()}) : store.remove('saved_links',key);
    return {value:{deleted:key},ops:[operation,audit(store,kind+'.remove',key)]};
  });
}

export function authorProfiles(sources) {
  return sources.map(source=>{
    const profile = articleAuthorProfile(source);
    return profile ? {...source,authorProfile:profile} : source;
  });
}

export async function followRecurringAuthor(store, source, inspect, signal) {
  const profile = source?.author && articleAuthorProfile(source);
  if (!profile) return;
  const [links,sources] = await Promise.all([store.all('saved_links'),store.all('sources')]);
  if (links.some(item=>item.kind==='author' && item.profiles.some(item=>item.canonical===profile.canonical))) return;
  const others = sources.some(item=>item.id!==source.id && item.author && item.text?.trim() &&
    articleAuthorProfile(item)?.canonical===profile.canonical);
  if (others) await followAuthor(store,{sourceId:source.id,name:source.author},inspect,signal,true);
}
