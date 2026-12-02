import { linkProfile } from './saved-links.mjs';

const clean = (value,max)=>typeof value==='string' ? value.replace(/\s+/g,' ').trim().slice(0,max) : '';
export const profilePreviewBytes = 1280 * 1024;
const blocked = /^(?:首页|小红书|哔哩哔哩|知乎|YouTube|用户主页|用户不存在|账号不存在|登录|请登录|安全验证|环境异常|页面不存在|profile|(?:page )?not found|log ?in|sign ?in|access denied|error|something went wrong)$/i;

export function supportedProfile(url) {
  let target;
  try { target=new URL(url); } catch { return null; }
  if (!/^https?:$/.test(target.protocol) || target.username || target.password || target.port || target.pathname.length>200) return null;
  const profile = linkProfile(target.origin+target.pathname);
  return profile.known && ['小红书','X','GitHub','YouTube','哔哩哔哩','知乎'].includes(profile.platform) ? profile : null;
}

export function checkProfileDestination(profile,url) {
  if (profile && supportedProfile(url)?.canonical!==profile.canonical) {
    throw new Error('作者主页跳转到其他页面，可能需要登录或授权。');
  }
}

export function readProfileMetadata(document,url,metadata) {
  const profile = supportedProfile(url);
  if (!profile) return metadata;
  const select = selector=>document.querySelector(selector)?.textContent;
  const image = selector=>document.querySelector(selector)?.getAttribute('src') || '';
  const tag = key=>document.querySelector('meta[property="'+key+'"],meta[name="'+key+'"]')?.getAttribute('content')?.trim();
  const socialImage = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
  const handle = new URL(url).pathname.split('/').filter(Boolean).at(-1).toLowerCase();
  let name, description, avatarUrl;
  if (profile.platform==='小红书') {
    name = select('.user-name') || metadata.title.match(/^(.+?)\s*[-–—|｜·]\s*小红书$/u)?.[1];
    description = select('.user-desc');
    avatarUrl = image('.avatar-wrapper img.user-image');
  } else if (profile.platform==='GitHub') {
    const username = document.querySelector('meta[property="profile:username"]')?.getAttribute('content');
    const heading = document.title.match(/^([\w-]+)\s*\((.+)\)(?:\s*[·|]\s*GitHub)?$/i);
    if (username?.toLowerCase()===handle) {
      name = select('.vcard-names .vcard-fullname,[itemprop="name"].vcard-fullname');
      description = select('.user-profile-bio');
      avatarUrl = image('img.avatar-user');
    }
    if (!name && heading?.[1].toLowerCase()===handle) name = heading[2];
    if (!name) name = select('.org-name,[itemprop="name"].org-title') || document.title.match(/^(.+?)\s+·\s+GitHub$/)?.[1];
    if (!name && document.querySelector('.org-header,.pagehead.orghead') && tag('og:title')?.toLowerCase()===handle) name=tag('og:title');
    description ||= select('.org-description');
    if (!avatarUrl && /^https:\/\/avatars\.githubusercontent\.com\//.test(socialImage)) avatarUrl=socialImage;
  } else if (profile.platform==='X') {
    for (const candidate of [metadata.title,document.title]) {
      const match = candidate.match(/^(?:\(\d+\)\s*)?(.+?)\s*\(@([a-z\d_]{1,15})\)\s*(?:on X|\/ X|on Twitter|\/ Twitter)$/i);
      if (match?.[2].toLowerCase()===handle) { name = match[1]; break; }
    }
    if (name) description = select('[data-testid="UserDescription"]');
    if (/^https:\/\/pbs\.twimg\.com\/profile_images\//.test(socialImage)) avatarUrl=socialImage;
  } else if (profile.platform==='YouTube') {
    name = select('yt-page-header-view-model h1,ytd-channel-name #text') || tag('og:title') || document.title.match(/^(.+?)\s*[-–—]\s*YouTube$/)?.[1];
    description = tag('og:description') || tag('description');
    avatarUrl = socialImage;
  } else if (profile.platform==='哔哩哔哩') {
    name = (metadata.title || document.title).match(/^(.+?)的个人空间(?:\s*[-–—|_].*)?$/u)?.[1] || select('#h-name,.upinfo .up-name');
    description = select('#h-sign,.signature') || tag('og:description');
    avatarUrl = image('#h-avatar,.upinfo img') || socialImage;
  } else if (profile.platform==='知乎') {
    name = select('.ProfileHeader-name') || (metadata.title || document.title).match(/^(.+?)\s*[-–—|]\s*知乎$/u)?.[1];
    description = select('.ProfileHeader-headline') || tag('og:description');
    avatarUrl = image('.ProfileHeader-avatar img') || socialImage;
  }
  const author = clean(name,160);
  if (!author || blocked.test(author) || (profile.platform==='小红书' && author===handle)) {
    return {...metadata,title:'',author:'',description:'',pageType:'profile'};
  }
  const bio = /^(?:enjoy the videos and music you love|bilibili is a leading|知乎，中文互联网)/i.test(description || '') ? '' : clean(description,400);
  return {...metadata,title:author,author,description:bio,avatarUrl, pageType:'profile',authorVerified:true};
}
