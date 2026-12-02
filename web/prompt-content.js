export const promptTypes = ['prompt','image','system','agent','skill','workflow','module'];

const marker = /^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:PROMPT[ \t]*(?:示例|范例)?|提示词[ \t]*(?:示例|范例)?)(?:\*\*)?[ \t]*[:：]?[ \t]*(?:$|(?<=[:：]))/im;
const notes = /\n[ \t]*(?:#{1,6}[ \t]+|\*\*)?(?:使用说明|使用建议|适用场景|示例图片|效果说明|补充说明|设计说明|原文要点|来源|解读|点评|注意事项)(?:\*\*)?[ \t]*(?:[:：][^\n]*|(?=\n|$))/i;
const referenceOnly = /^(?:#{1,6}[ \t]+)?(?:原文要点|PromptSpace 应用建议|适用场景|验收检查)[ \t]*(?:[:：]|\n|$)/i;

export function extractPrompt(text) {
  const body = String(text ?? '').replace(/\r\n?/g,'\n').trim();
  const match = marker.exec(body);
  if (!match) return {details:body,prompt:''};
  let prompt = body.slice(match.index + match[0].length).trim();
  const trailing = notes.exec(prompt);
  const explanation = trailing ? prompt.slice(trailing.index).trim() : '';
  if (trailing) prompt = prompt.slice(0,trailing.index).trim();
  const fence = /^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1(?=\s|$)/.exec(prompt);
  if (fence) {
    const after = prompt.slice(fence[0].length).trim();
    return {details:[body.slice(0,match.index).trim(),after,explanation].filter(Boolean).join('\n\n'),prompt:fence[2].trim()};
  }
  return {details:[body.slice(0,match.index).trim(),explanation].filter(Boolean).join('\n\n'),prompt};
}

export function promptContent(asset) {
  let body = String(asset?.body ?? '').replace(/\r\n?/g,'\n').trim();
  if (!promptTypes.includes(asset?.type)) return {details:body,prompt:''};
  if (typeof asset.details === 'string') return {details:asset.details,prompt:body};
  if (asset.sourceEntry) {
    const lines = body.split('\n');
    if (/^\d+\s/.test(lines[0])) body = lines.slice(1).join('\n').trim();
  }
  const extracted = extractPrompt(body);
  if (extracted.prompt || asset.sourceEntry || (asset.sourceRef && referenceOnly.test(body))) return extracted;
  return {details:'',prompt:body};
}

export function sourcePromptOptions(asset) {
  const secondary = Array.isArray(asset?.promptVariants) ? asset.promptVariants : [];
  if (!asset || !promptTypes.includes(asset.type)) return [];
  const primary = asset.promptSource ?? (asset.sourceIds?.[0] ? {sourceId:asset.sourceIds[0],entry:asset.sourceEntry ?? null} : null);
  return primary ? [{...primary, key:'primary'}, ...secondary.map((item,index)=>({...item,key:String(index)}))] : [];
}

export function promptOptionAsset(asset, option) {
  if (!option || option.key === 'primary') return asset;
  return {...asset, body:option.body, details:option.details, summary:option.summary, cover:option.cover,
    illustration:option.cover ? {sourceId:option.sourceId,entry:option.entry,caption:option.caption} : undefined};
}
