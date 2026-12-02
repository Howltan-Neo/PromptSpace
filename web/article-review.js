const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);

function externalURL(value) {
  try {
    const url = new URL(value);
    return ['http:','https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function evidencePosition(text, section) {
  const quote = String(section?.excerpt ?? '');
  const stored = section?.offset;
  const start = Number.isSafeInteger(stored) && text.slice(stored,stored+quote.length)===quote
    ? stored : text.indexOf(quote);
  return {start,end:start<0 ? -1 : start+quote.length};
}

export function renderArticleReview(detail) {
  const {proposal,source} = detail;
  const draft = proposal.draft ?? {};
  const text = String(source?.text ?? '').replace(/\r\n?/g,'\n');
  const position = evidencePosition(text,proposal.section);
  const start = position.start<0 ? 0 : Math.max(0,position.start-500);
  const end = position.start<0 ? Math.min(text.length,1000) : Math.min(text.length,position.end+500);
  const before = text.slice(start,position.start<0 ? end : position.start);
  const quote = position.start<0 ? '' : text.slice(position.start,position.end);
  const after = position.start<0 ? '' : text.slice(position.end,end);
  const href = externalURL(source?.url);
  const sourceTitle = source?.title || '原始文章';
  const origin = proposal.section?.origin || '整理';
  const photos = (source?.files ?? []).filter(file=>/^image\/(?:png|jpeg|webp|gif)$/.test(file.type) &&
    Number.isInteger(file.entry) && file.entry===proposal.section?.number && /^[a-z0-9-]+$/i.test(file.id));
  const canRedo = proposal.status==='pending' && Boolean(text) && position.start>=0;
  return `<section class="article-review" aria-label="文章与提炼结果对照">
    <div class="article-review-columns">
      <section class="article-review-pane" aria-labelledby="article-review-source-title">
        <div class="article-review-head"><div><h3 id="article-review-source-title">原始文章</h3><p>${escape(sourceTitle)}</p></div>
          ${href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">阅读原文 ↗</a>` : ''}</div>
        ${text ? `<p class="article-review-label">当前草稿的对应原文</p><div class="article-review-evidence" tabindex="0">${start?'…':''}${escape(before)}${quote?`<mark>${escape(quote)}</mark>`:''}${escape(after)}${end<text.length?'…':''}</div>
          ${photos.length ? `<div class="article-review-images">${photos.map(file=>`<figure><img src="/api/files/${encodeURIComponent(file.id)}" alt="${escape(file.caption || '文章配图')}" loading="lazy">${file.caption?`<figcaption>${escape(file.caption)}</figcaption>`:''}</figure>`).join('')}</div>` : ''}
          <label class="article-review-label" for="review-source-text">选择需要重新分析的原文</label>
          <textarea id="review-source-text" rows="10" readonly aria-describedby="review-source-help">${escape(text)}</textarea>
          <small id="review-source-help">可以选中正文中的一段，初始选中当前草稿对应的原文。</small>` :
          '<p>当前提案没有可用的原文快照。</p>'}
      </section>
      <section class="article-review-pane" aria-labelledby="article-review-draft-title">
        <div class="article-review-head"><div><h3 id="article-review-draft-title">提炼资料</h3><p>${escape(origin)}</p></div></div>
        <h4>${escape(draft.title || '未命名草稿')}</h4>
        ${draft.summary ? `<p class="article-review-summary">${escape(draft.summary)}</p>` : ''}
        ${draft.details ? `<details class="article-review-details"><summary>详情</summary><div>${escape(draft.details)}</div></details>` : ''}
        <p class="article-review-label">Prompt</p><div class="article-review-prompt">${escape(draft.body || '')}</div>
        ${canRedo ? `<form id="article-redo-form" class="article-review-redo">
          <input type="hidden" name="id" value="${escape(proposal.id)}">
          <div class="field"><label for="review-redo-scope">重新分析范围</label><select id="review-redo-scope" name="scope">
            <option value="selected">仅处理选中内容</option><option value="nearby">加入相邻内容</option><option value="full">参考全文</option></select></div>
          <div class="field"><label for="review-redo-instructions">补充要求</label><textarea id="review-redo-instructions" name="instructions" maxlength="2000" rows="3" placeholder="例如，突出动效持续时间和移动端适配"></textarea></div>
          ${photos.length ? '<label class="article-review-image-choice"><input type="checkbox" name="images"> 参考对应示例图</label>' : ''}
          <div class="form-error" role="alert"></div><div class="article-review-actions"><button type="submit" class="button button-secondary">重新分析</button></div>
        </form>` : ''}
      </section>
    </div>
  </section>`;
}

export function focusArticleEvidence(root,detail) {
  const textarea = root.querySelector('#review-source-text');
  if (!textarea) return false;
  const position = evidencePosition(textarea.value,detail.proposal.section);
  if (position.start<0) return false;
  textarea.setSelectionRange(position.start,position.end);
  return true;
}
