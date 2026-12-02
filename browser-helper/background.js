const promptSpace = 'http://127.0.0.1:4173';

function profileId(value) {
  try {
    const url = new URL(value);
    if (url.protocol!=='https:' || !/^(?:www\.)?xiaohongshu\.com$/.test(url.hostname) || url.username || url.password || url.port) return '';
    return url.pathname.match(/^\/user\/profile\/([\da-f]{24})\/?$/i)?.[1].toLowerCase() ?? '';
  } catch { return ''; }
}

// This function runs in an isolated world on the authorized profile tab.
function readDisplayedProfile(id) {
  if (location.pathname.replace(/\/$/,'').toLowerCase()!=='/user/profile/'+id) return null;
  const name = document.querySelector('.user-name')?.innerText?.trim();
  if (!name || name===id || name.length>160 || /^(?:小红书|用户主页|登录|请登录|用户不存在)$/.test(name)) return null;
  const avatar = document.querySelector('.avatar-wrapper img.user-image');
  return {name,description:document.querySelector('.user-desc')?.innerText?.trim().slice(0,400) || '',
    avatarUrl:avatar?.currentSrc || avatar?.src || '',profileId:id};
}

async function readTab(tabId,id) {
  try {
    const [value] = await chrome.scripting.executeScript({target:{tabId},func:readDisplayedProfile,args:[id]});
    return value?.result;
  } catch { return null; }
}

async function recognize(url) {
  const id = profileId(url);
  if (!id) return recognizePublicAuthor(url);
  const existing = await chrome.tabs.query({url:['https://www.xiaohongshu.com/user/profile/*','https://xiaohongshu.com/user/profile/*']});
  for (const tab of existing.filter(tab=>profileId(tab.url)===id)) {
    const found = await readTab(tab.id,id);
    if (found) return found;
  }
  const tab = await chrome.tabs.create({url,active:true});
  const deadline = Date.now()+32000;
  while (Date.now()<deadline) {
    const current = await chrome.tabs.get(tab.id).catch(()=>null);
    if (!current) return {error:'作者主页已关闭，请重新点击识别。'};
    if (profileId(current.url)===id) {
      const found = await readTab(tab.id,id);
      if (found) {
        await chrome.tabs.remove(tab.id).catch(()=>{});
        return found;
      }
    }
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  return {error:'浏览器未读到作者资料。请在已打开的页面确认登录和主页可以显示，然后重新点击识别。'};
}

function publicAuthor(value) {
  const url=websiteUrl(value);
  if (!url) return null;
  const host=url.hostname.replace(/^www\./,'');
  const path=url.pathname.replace(/\/$/,'');
  const platforms=[['GitHub',/^github\.com$/,/^\/[\w-]+$/],['X',/^(?:x|twitter)\.com$/,/^\/[\w]{1,15}$/],
    ['YouTube',/^youtube\.com$/,/^\/(?:@[^/]+|channel\/[\w-]+)$/],['哔哩哔哩',/^space\.bilibili\.com$/,/^\/\d+$/],
    ['知乎',/^zhihu\.com$/,/^\/people\/[\w.-]+$/]];
  const platform=platforms.find(([,domain,pattern])=>domain.test(host)&&pattern.test(path))?.[0];
  return platform ? {url,platform,path} : null;
}

function displayedPublicAuthor(origin,path,platform) {
  if (location.origin!==origin || location.pathname.replace(/\/$/,'').toLowerCase()!==path.toLowerCase() || document.readyState==='loading') return null;
  const tag=key=>document.querySelector('meta[property="'+key+'"],meta[name="'+key+'"]')?.getAttribute('content')?.trim()||'';
  const text=selector=>document.querySelector(selector)?.innerText?.trim()||'';
  const title=document.title.trim();
  let name,description,avatarUrl;
  if (platform==='GitHub') {
    name=text('.vcard-fullname,.org-name,[itemprop="name"].org-title') || title.match(/^.+?\s*\((.+)\)\s*·\s*GitHub$/)?.[1] || title.match(/^(.+?)\s+·\s+GitHub$/)?.[1];
    description=text('.user-profile-bio,.org-description');
    avatarUrl=document.querySelector('img.avatar-user')?.src||'';
  } else if (platform==='X') {
    name=text('[data-testid="UserName"]').split('\n')[0] || title.match(/^(?:\(\d+\)\s*)?(.+?)\s*\(@[\w]+\)\s*\/ X$/)?.[1];
    description=text('[data-testid="UserDescription"]');
    avatarUrl=tag('og:image');
  } else if (platform==='YouTube') {
    name=text('yt-page-header-view-model h1,ytd-channel-name #text') || tag('og:title') || title.match(/^(.+?)\s*-\s*YouTube$/)?.[1];
    description=tag('og:description')||tag('description'); avatarUrl=tag('og:image');
  } else if (platform==='哔哩哔哩') {
    name=title.match(/^(.+?)的个人空间(?:\s*[-–—|_].*)?$/u)?.[1] || text('#h-name,.upinfo .up-name');
    description=text('#h-sign,.signature')||tag('og:description'); avatarUrl=tag('og:image');
  } else if (platform==='知乎') {
    name=text('.ProfileHeader-name') || title.match(/^(.+?)\s*[-–—|]\s*知乎$/u)?.[1];
    description=text('.ProfileHeader-headline')||tag('og:description');
    avatarUrl=document.querySelector('.ProfileHeader-avatar img')?.src||'';
  }
  if (!name || /^(?:X|YouTube|知乎|哔哩哔哩|加载中|首页|Profile|Page not found|Sign in|Log in)$/i.test(name)) return null;
  if (/^(?:enjoy the videos and music you love|知乎，中文互联网)/i.test(description||'')) description='';
  return {pageUrl:location.origin+location.pathname,name:name.slice(0,160),description:(description||'').slice(0,400),avatarUrl};
}

async function recognizePublicAuthor(value) {
  const target=publicAuthor(value);
  if (!target) return {error:'浏览器助手未找到此平台支持的作者主页。'};
  return readGrantedPage(target.url,displayedPublicAuthor,[target.url.origin,target.path,target.platform],
    result=>!!result?.name,'浏览器未能核实作者昵称。请在打开的主页确认登录或访问状态，再次识别。');
}

function websiteUrl(value) {
  try {
    const url=new URL(value);
    if (url.protocol==='http:' && !url.port) url.protocol='https:';
    if (url.protocol==='https:' && !url.port && !url.username && !url.password &&
        /^(?:[a-z\d-]+\.)+[a-z][a-z\d-]+$/.test(url.hostname) && !/\.(?:local|localhost|lan|internal|test|invalid|example)$/.test(url.hostname) &&
        !/(?:^|\/)(?:login|signin|oauth|authorize|settings|account|admin|private|token|reset|invite)(?:[/._-]|$)/i.test(url.pathname)) return url;
  } catch {}
  return null;
}

function displayedWebsite(origin) {
  if (location.origin!==origin || document.readyState==='loading' ||
      document.querySelector('input[type="password"],iframe[src*="captcha"],.g-recaptcha')) return null;
  const meta=selector=>document.querySelector(selector)?.getAttribute('content')?.trim() || '';
  let structured;
  for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,8)) {
    if (!script.textContent || script.textContent.length>64000) continue;
    try {
      const json=JSON.parse(script.textContent);
      const rows=Array.isArray(json) ? json : Array.isArray(json?.['@graph']) ? json['@graph'] : [json];
      structured=rows.slice(0,40).find(row=>row && [row['@type']].flat().includes('WebSite') && typeof row.url==='string' &&
        typeof row.name==='string' && URL.canParse(row.url,location.href) && new URL(row.url,location.href).origin===origin);
      if (structured) break;
    } catch {}
  }
  const siteName=meta('meta[property="og:site_name"],meta[name="application-name"]')||structured?.name?.trim()||'';
  const heading=document.querySelector('main h1,[role="main"] h1,h1')?.innerText?.trim() || '';
  const label=meta('meta[property="og:title"]') || document.title.trim();
  if (/^(?:(?:just a moment|access denied|forbidden|page not found)\b|请登录|安全验证|访问受限)/i.test(label)) return null;
  const generic=/^(?:loading(?:\.{1,3})?|untitled|home|首页|正在加载)$/i.test(label) || label.toLowerCase()===location.hostname;
  const title=generic || !label ? (location.pathname==='/' && siteName) || heading : label;
  if (!title) return null;
  const root=document.querySelector('main,[role="main"]') || document.body;
  const paragraph=[...(root?.querySelectorAll('p') ?? [])].slice(0,8)
    .filter(node=>node.getClientRects().length&&!node.closest('nav,footer,form,aside,[role="dialog"],[hidden],[aria-hidden="true"]'))
    .map(node=>node.innerText.replace(/\s+/g,' ').trim())
    .find(text=>text.length>=36 && text.length<=400 && !/cookies?|privacy policy|javascript|隐私政策|请登录|启用脚本/i.test(text));
  return {pageUrl:location.origin+location.pathname,title:title.slice(0,180),
    siteName:siteName.slice(0,160),
    description:(meta('meta[property="og:description"],meta[name="description"]') || paragraph ||
      (location.pathname==='/' && typeof structured?.description==='string' ? structured.description : '')).slice(0,400)};
}

async function recognizeWebsite(value) {
  const requested=websiteUrl(value);
  if (!requested) return {error:'浏览器助手支持可访问的 HTTPS 网站资料页。'};
  return readGrantedPage(requested,displayedWebsite,[requested.origin],result=>!!websiteUrl(result?.pageUrl),
    '浏览器未读取到网页资料。若页面要求登录或跳转到了另一个网站，请打开可访问的最终公开页面重新收藏。');
}

async function readGrantedPage(requested,func,args,valid,unavailable) {
  const grants={origins:[requested.origin+'/*']};
  if (!await chrome.permissions.contains(grants)) {
    const page=await chrome.tabs.create({url:chrome.runtime.getURL('permission.html')+'#'+new URLSearchParams({origin:requested.origin}),active:true});
    const deadline=Date.now()+27000;
    while (!await chrome.permissions.contains(grants)) {
      if (Date.now()>=deadline || !await chrome.tabs.get(page.id).catch(()=>null)) return {error:'网站读取尚未授权。授权后可重新点击识别。'};
      await new Promise(resolve=>setTimeout(resolve,500));
    }
  }
  const tabs=await chrome.tabs.query({url:[requested.origin+'/*']});
  const read=async tab=>{
    const tabUrl=websiteUrl(tab.url);
    if (tab.status!=='complete' || tabUrl?.origin!==requested.origin) return null;
    const [value]=await chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).catch(()=>[]);
    return valid(value?.result) ? value.result : null;
  };
  const existing=tabs.find(tab=>{const url=websiteUrl(tab.url);return url?.pathname===requested.pathname && url.search===requested.search;});
  if (existing) {
    const result=await read(existing);
    if (result) return result;
  }
  const page=await chrome.tabs.create({url:requested.href,active:true});
  const deadline=Date.now()+9500;
  while (Date.now()<deadline) {
    const tab=await chrome.tabs.get(page.id).catch(()=>null);
    if (!tab) break;
    const result=await read(tab);
    if (result) { await chrome.tabs.remove(page.id).catch(()=>{}); return result; }
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  return {error:unavailable};
}

chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if (sender.id!==chrome.runtime.id || sender.origin!==promptSpace || sender.frameId!==0 || !['recognize-profile','recognize-website'].includes(message?.type)) return false;
  const read=message.type==='recognize-website' ? recognizeWebsite : recognize;
  read(message.url).then(respond,()=>respond({error:'浏览器助手无法读取页面，请检查扩展权限后重试。'}));
  return true;
});
