export function capturePlatform(url) {
  const host = url.hostname.replace(/^(?:www|mobile)\./,'');
  const path = url.pathname;
  if (host==='mp.weixin.qq.com' && /^\/s(?:\/|$)/.test(path)) return 'wechat';
  if (host==='xiaohongshu.com' && /^\/(?:explore|discovery\/item)\/[a-z\d]+\/?$/i.test(path)) return 'xiaohongshu';
  if ((host==='x.com' || host==='twitter.com') && /^\/(?:[\w]+|i\/web)\/status\/\d+\/?$/.test(path)) return 'x';
  if (host==='github.com' && /^\/[\w.-]+\/[\w.-]+(?:\/blob\/.+\/readme(?:\.[\w.-]+)?)?\/?$/i.test(path)
      && !/^\/(?:settings|orgs|topics|marketplace|collections|sponsors|apps|features|about|login)\//i.test(path)) return 'github';
  if ((host==='zhuanlan.zhihu.com' && /^\/p\/\d+\/?$/.test(path)) ||
      (host==='zhihu.com' && /^\/question\/\d+(?:\/answer\/\d+)?\/?$/.test(path))) return 'zhihu';
  return '';
}

function first(document, selectors) {
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (element?.textContent.trim()) return element;
  }
  return null;
}

export function platformDocument(document,url) {
  const platform = capturePlatform(url);
  if (!platform) return null;
  let root;
  let title;
  let author;
  if (platform==='wechat') {
    root = first(document,['#js_content']);
    title = first(document,['#activity-name']);
    author = first(document,['#js_name']);
  } else if (platform==='xiaohongshu') {
    const text = first(document,['#detail-desc','.note-content .desc']);
    if (text) {
      root = document.createElement('section');
      const paragraph = document.createElement('p');
      paragraph.textContent = text.textContent.trim();
      root.append(paragraph);
      for (const image of document.querySelectorAll('.media-container .swiper-slide img,.note-slider img')) {
        const source = image.getAttribute('data-src') || image.getAttribute('src');
        if (source && ![...root.querySelectorAll('img')].some(item=>item.getAttribute('src')===source)) {
          const copy = document.createElement('img');
          copy.setAttribute('src',source);
          root.append(copy);
        }
      }
    }
    title = first(document,['#detail-title']);
    author = first(document,['.author-container .username']);
  } else if (platform==='x') {
    const post = [...document.querySelectorAll('article[data-testid="tweet"]')].find(item=>
      [...item.querySelectorAll('time')].some(time=>time.closest('a')?.getAttribute('href')?.match(/\/status\/(\d+)/)?.[1]===url.pathname.match(/\/status\/(\d+)/)?.[1]));
    const message = post?.querySelector('[data-testid="tweetText"]');
    if (message?.textContent.trim()) {
      root = document.createElement('section');
      const paragraph = document.createElement('p');
      for (const child of message.childNodes) paragraph.append(child.cloneNode(true));
      root.append(paragraph);
      for (const image of post.querySelectorAll('[data-testid="tweetPhoto"] img')) root.append(image.cloneNode(true));
    }
  } else if (platform==='github') {
    root = first(document,['#readme article','#readme .markdown-body','article.markdown-body']);
    return {root,title:url.pathname.split('/').slice(1,3).join('/')+' README',author:url.pathname.split('/')[1]};
  } else if (platform==='zhihu') {
    const answer = url.pathname.match(/\/answer\/(\d+)/)?.[1];
    if (answer) {
      const item = [...document.querySelectorAll('.AnswerItem[data-zop]')].find(candidate=>{
        try {return String(JSON.parse(candidate.getAttribute('data-zop')).itemId)===answer;} catch {return false;}
      });
      root = item && first(item,['.RichContent-inner .RichText','.RichContent-inner']);
      author = item && first(item,['.AuthorInfo-name']);
    } else {
      root = first(document,['.Post-RichText','.QuestionHeader-detail .RichText']);
      author = first(document,['.Post-Author .AuthorInfo-name']);
    }
    title = first(document,['.Post-Title','.QuestionHeader-title']);
  }
  return {root,title:title?.textContent.trim(),author:author?.textContent.trim()};
}
