import { assetDisplayTitle } from './asset-detail.js';
import { promptContent,promptTypes } from './prompt-content.js';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[char]);

const types = {prompt:'文本 Prompt',image:'生图 Prompt',system:'System Prompt',agent:'Agent 指令',skill:'Skill',workflow:'工作流',module:'指令模块',article:'文章'};
const placeholders = /\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)(\?)?(?:\|([^{}]*))?\s*\}\}/gu;

export function getComposerPreview({assets=[],selected=[],values={}}={}) {
  const byId = new Map(assets.map(asset=>[asset.id,asset]));
  const unavailable = selected.filter(id=>!byId.has(id) || byId.get(id).status==='trash');
  const template = selected.map(id=>{
    const asset=byId.get(id);
    if (!asset || asset.status==='trash') return '';
    return promptTypes.includes(asset.type) ? promptContent(asset).prompt : asset.body || '';
  }).filter(Boolean).join('\n\n');
  const variables = new Map();
  for (const match of template.matchAll(placeholders)) {
    if (!variables.has(match[1])) variables.set(match[1],{
      name:match[1], required:match[2]!=='?' && match[3]===undefined,
      defaultValue:match[3]?.trim(),
    });
  }
  const missing=[...variables.values()].filter(variable=>variable.required && !String(values[variable.name] ?? '').trim()).map(variable=>variable.name);
  const output=template.replace(placeholders,(whole,name,optional,defaultValue)=>{
    const value=Object.hasOwn(values,name) ? values[name] : undefined;
    if(value!==undefined && value!==null && String(value).trim())return String(value);
    if(defaultValue!==undefined)return defaultValue.trim();
    return optional?'':whole;
  });
  return {output,missing,unavailable,variables:[...variables.values()]};
}

export function renderComposerAssets({assets=[],selected=[],query='',guest=false}={}) {
  const term=String(query).trim().toLocaleLowerCase();
  const items=assets.filter(asset=>asset.status==='active' &&
    (!term || [asset.title,asset.type,types[asset.type],asset.category,...(asset.tags || [])].some(value=>String(value || '').toLocaleLowerCase().includes(term))));
  if(!items.length)return '<p class="composer-empty">没有找到符合条件的资产。</p>';
  return items.map(asset=>{
    const added=selected.includes(asset.id);
    return `<div class="composer-asset"><div><strong>${escapeHTML(assetDisplayTitle(asset))}</strong><span>${escapeHTML(types[asset.type] || asset.type)}${asset.category ? ' · '+escapeHTML(asset.category):''}</span></div><button type="button" class="button button-secondary" data-action="compose-add" data-id="${escapeHTML(asset.id)}" aria-label="添加 ${escapeHTML(assetDisplayTitle(asset))}" ${added||guest?'disabled':''}>${added?'已添加':'添加'}</button></div>`;
  }).join('');
}

export function renderComposerOrder({assets=[],selected=[],guest=false}={}) {
  if(!selected.length)return '<p class="composer-empty">从上方添加资产，开始编排。</p>';
  const byId=new Map(assets.map(asset=>[asset.id,asset]));
  return selected.map((id,index)=>{
    const asset=byId.get(id);
    const available=asset && asset.status!=='trash';
    const title=assetDisplayTitle(asset) || '已删除的资产';
    return `<div class="compose-item composer-order-item" draggable="${!guest}" data-index="${index}"><div class="composer-order-copy"><strong>${escapeHTML(title)}</strong><span>${available?escapeHTML(types[asset.type] || asset.type)+' · 可拖动排序':'资产不可用，请移除或恢复'}</span></div><div class="composer-order-actions"><button type="button" class="icon-button" data-action="compose-up" data-index="${index}" aria-label="上移 ${escapeHTML(title)}" ${guest||index===0?'disabled':''}>↑</button><button type="button" class="icon-button" data-action="compose-down" data-index="${index}" aria-label="下移 ${escapeHTML(title)}" ${guest||index===selected.length-1?'disabled':''}>↓</button><button type="button" class="icon-button" data-action="compose-remove" data-index="${index}" aria-label="移除 ${escapeHTML(title)}" ${guest?'disabled':''}>×</button></div></div>`;
  }).join('');
}

export function renderComposerVariables({assets=[],selected=[],values={}}={}) {
  const {variables}=getComposerPreview({assets,selected,values});
  if(!variables.length)return `<p class="composer-empty">${selected.length?'当前组合没有需要填写的变量。':'添加资产后会显示需要填写的变量。'}</p>`;
  return variables.map(variable=>{
    const label=variable.required?'必填':variable.defaultValue!==undefined?'默认值':'选填';
    const placeholder=variable.defaultValue!==undefined ? `默认：${variable.defaultValue}` : `填写 ${variable.name}`;
    return `<div class="field composer-variable"><label>${escapeHTML(variable.name)} <small>${label}</small><input class="compose-variable" data-name="${escapeHTML(variable.name)}" value="${escapeHTML(values[variable.name] ?? '')}" placeholder="${escapeHTML(placeholder)}" ${variable.required?'required':''}></label></div>`;
  }).join('');
}

export function renderComposerPage({assets=[],compositions=[],selected=[],values={},guest=false,query=''}={}) {
  const context={assets,selected,values,guest,query};
  const preview=getComposerPreview(context);
  const available=selected.length>0 && !preview.missing.length && !preview.unavailable.length;
  const status=preview.unavailable.length?'包含不可用的资产，请先处理。':preview.missing.length?`请填写必填变量：${preview.missing.join('、')}`:selected.length?'组合已就绪':'添加资产以开始组合。';
  const saved=compositions.map(item=>`<div class="composer-saved-item"><div><strong>${escapeHTML(item.title)}</strong><span>${item.assetIds?.length ?? 0} 项资产</span></div><button type="button" class="button button-secondary" data-action="load-composition" data-id="${escapeHTML(item.id)}">打开</button></div>`).join('');
  return `<div class="composer-page"><div class="page-heading"><div><h1>组合工作台</h1><p>挑选资产，编排顺序，得到可复用的 Prompt。</p></div><button type="button" class="button button-secondary" data-action="compose-new">新建组合</button></div>
  <div class="composer-layout"><div class="composer-editor">
    <section class="panel composer-section"><div class="composer-section-head"><div><h2>添加资产</h2><p>搜索名称、类型或标签。</p></div></div><label class="search-box composer-search"><span class="composer-search-icon" aria-hidden="true">⌕</span><input type="search" id="compose-search" value="${escapeHTML(query)}" placeholder="搜索资产" aria-label="搜索可添加的资产"></label><div id="compose-assets" class="composer-assets">${renderComposerAssets(context)}</div></section>
    <section class="panel composer-section"><div class="composer-section-head"><div><h2>调整顺序</h2><p>拖动或使用上下按钮调整顺序。</p></div><span class="composer-section-count">${selected.length} 项</span></div><div id="compose-list" class="composer-order">${renderComposerOrder(context)}</div></section>
    <section class="panel composer-section"><div class="composer-section-head"><div><h2>填写变量</h2><p>变量会替换模板中的占位内容。</p></div></div><div id="compose-vars" class="form-grid">${renderComposerVariables(context)}</div></section>
  </div><aside class="composer-side"><section class="panel composer-preview-panel"><div class="composer-section-head"><div><h2>预览结果</h2><p>随编排和填写实时更新。</p></div></div><div id="compose-preview" class="composer-preview prose ${preview.output?'':'muted'}">${escapeHTML(preview.output || '选择资产后，组合结果会显示在这里。')}</div><p id="compose-status" class="composer-status" role="status">${escapeHTML(status)}</p><div class="composer-preview-actions"><button type="button" class="button button-primary" data-action="copy-composition" ${available?'':'disabled'}>复制结果</button><button type="button" class="button button-secondary" data-action="save-composition" ${selected.length&&!preview.unavailable.length&&!guest?'':'disabled'}>保存组合</button></div></section>
    <section class="panel composer-saved"><div class="composer-section-head"><div><h2>已保存的组合</h2><p>打开后可以继续调整。</p></div></div>${saved || '<p class="composer-empty">保存组合后，可在这里再次打开。</p>'}</section></aside></div></div>`;
}
