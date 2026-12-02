import { assetDisplayTitle } from './asset-detail.js';
import { articleSourceLabel } from './articles.js';
import { promptOptionAsset, sourcePromptOptions } from './prompt-content.js';

const folderNames = {微信:'微信文章',小红书:'小红书文章',抖音:'抖音文章',X:'X 文章'};

export function sourceCollections(data) {
  const sources = new Map(data.sources.filter(source=>source.hasText).map(source=>[source.id,source]));
  const folders = new Map();
  for (const article of data.assets.filter(item=>item.type==='article' && item.status==='active' && !item.demo)) {
    const source = sources.get(article.sourceArticleId ?? article.sourceIds?.[0]);
    if (source) folders.set(source.id,{source,name:source.title || article.title,assets:[]});
  }
  for (const asset of data.assets.filter(item=>['prompt','image','system'].includes(item.type) && item.status==='active' && !item.demo)) {
    const bySource = new Map();
    for (const option of sourcePromptOptions(asset)) {
      const source = sources.get(option.sourceId);
      if (!source) continue;
      if (bySource.has(source.id)) continue;
      bySource.set(source.id,option);
      const folder = folders.get(source.id) ?? {source,name:source.title || '未命名文章',assets:[]};
      folder.assets.push({asset:promptOptionAsset(asset,option),option});
      folders.set(source.id,folder);
    }
  }
  const roots = new Map();
  for (const item of folders.values()) {
    const platform = articleSourceLabel(item.source);
    const title = folderNames[platform] || (platform==='GitHub' ? 'GitHub 资料' : '其他来源');
    item.assets.sort((a,b)=>(a.option.entry ?? 0)-(b.option.entry ?? 0) ||
      assetDisplayTitle(a.asset).localeCompare(assetDisplayTitle(b.asset),'zh-CN'));
    const root = roots.get(title) ?? [];
    root.push(item);
    roots.set(title,root);
  }
  return {roots,folders};
}

export function sourceFolderCategory(asset) {
  const title = assetDisplayTitle(asset);
  if (/悬停|光标|鼠标|指针|拖拽|hover|cursor|pointer|drag/i.test(title)) return '鼠标交互效果';
  if (/动效|动画|滚动|视差|过渡|animation|motion|scroll|transition/i.test(title)) return '网页动态效果';
  if (/布局|视觉|阴影|渐变|组件|样式|页面结构|内容展示|信息组织|grid|layout|gradient/i.test(title+' '+asset.category)) return '前端视觉效果';
  return asset.category || '其他';
}
