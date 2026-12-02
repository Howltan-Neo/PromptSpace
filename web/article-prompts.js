const escape = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

export function articlePromptDraftForm(source, result, assets, images=true) {
  const drafts = result.drafts ?? [];
  const cards = drafts.map((item,index)=>`<details class="prompt-draft" ${drafts.length===1?'open':''}>
    <summary><span>${escape(item.title)}</span><span class="muted small">${escape(item.origin)}</span></summary>
    <div class="form-grid prompt-draft-fields">
      <label class="small prompt-draft-include"><input name="include" type="checkbox" value="${index}"${item.include===false?'':' checked'}> 送审这条 Prompt</label>
      <div class="field"><label for="draft-title-${index}">标题</label><input id="draft-title-${index}" name="title-${index}" maxlength="160" value="${escape(item.title)}"></div>
      <div class="field"><label for="draft-category-${index}">功能分类</label><input id="draft-category-${index}" name="category-${index}" maxlength="60" list="prompt-categories" value="${escape(item.category)}"></div>
      <div class="field"><label for="draft-target-${index}">归入资料卡</label><select id="draft-target-${index}" name="target-${index}">
        <option value="">根据标题匹配</option>${assets.map(asset=>`<option value="${escape(asset.id)}"${asset.id===(item.target ?? item.targetId)?' selected':''}>${escape(asset.title)}</option>`).join('')}</select></div>
      <div class="field"><label for="draft-prompt-${index}">Prompt</label><textarea id="draft-prompt-${index}" name="prompt-${index}" rows="5" maxlength="12000">${escape(item.prompt)}</textarea></div>
      <div class="field"><label for="draft-details-${index}">详情</label><textarea id="draft-details-${index}" name="details-${index}" rows="3" maxlength="18000">${escape(item.details)}</textarea></div>
    </div></details>`).join('');
  return `<form id="article-prompt-form" class="form-grid">
    <p class="small muted">${escape(source.title)}${result.saved ? ` · 已收录 ${result.saved} 个来源版本` : ''}</p>
    <div class="form-error" role="alert"></div>
    ${drafts.length ? '<div class="form-actions prompt-draft-actions"><button class="button button-primary" type="submit">送审所选</button></div>' : ''}
    ${cards || '<p>没有提取到新的可直接复制的 Prompt。</p>'}
    <datalist id="prompt-categories"><option>前端视觉效果</option><option>网页动态效果</option><option>鼠标交互效果</option></datalist>
    ${result.pending ? `<div class="prompt-draft-tools"><p class="small muted">${result.pending} 项内容可由 AI 根据文章建议补充。</p>
    ${result.canGenerate ? `<label class="small"><input type="checkbox" name="images"${images?' checked':''}> 参考示例图</label>
    <button class="button button-secondary" type="button" data-action="generate-article-prompts" data-id="${escape(source.id)}">用 AI 补充</button>` :
    '<a class="text-link" href="#models" data-action="close-dialog">配置模型</a>'}</div>`:''}
    </form>`;
}

export function selectedArticleDrafts(drafts, values) {
  return values.getAll('include').map(value=>{
    const original = drafts[Number(value)];
    const read = field => String(values.get(field+'-'+value) ?? '').trim();
    const title = read('title');
    const category = read('category');
    const prompt = read('prompt');
    if (!title || !category || !prompt) throw new Error('请填写所选草稿的标题、分类和 Prompt。');
    return {...original,title,category,prompt,details:read('details'),targetId:read('target')};
  });
}
