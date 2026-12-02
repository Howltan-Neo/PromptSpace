import { promptContent } from './prompt-content.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);

export function assetDisplayTitle(asset) {
  const title=String(asset?.title || '').trim();
  const entries = asset?.sourceRef?.entries;
  const reference = Array.isArray(entries) ? entries.find(item => item?.number === asset.sourceEntry) : null;
  if (reference?.title === title) return title;
  const entry = asset?.sourceEntry;
  const legacy = Number.isSafeInteger(entry) && entry > 0
    ? new RegExp(`^0*${entry}(?:\\s+[.、:：_-]?\\s*|[、：_-]\\s*)`)
    : null;
  const numbered = title.replace(legacy?.test(title) ? legacy : /^(?:\[\d+\]|【\d+】)\s*|^[0０][0-9０-９]+[ \t]+(?!\s|(?:年|月|日|号|点|时)(?:\s|$))|^\d+(?:[、：)）_-]\s*|[.:]\s+|\.(?=[^\d.]))/, '');
  return numbered || title;
}

export function assetPrompt(asset) {
  return promptContent(asset).prompt;
}

function comparisonText(value) {
  return value.normalize('NFKC').replace(/\s/gu, '').replace(/[。.!！？?；;]+$/u, '');
}

export function assetDetailSections(asset) {
  const summary = String(asset?.summary ?? '').trim();
  const {details,prompt} = promptContent(asset);
  const detail = details.trim();
  const brief = comparisonText(summary);
  const expanded = comparisonText(detail.replace(/^(?:#{1,6}[ \t]+)?(?:详情|简介|摘要|原文要点|效果说明)[ \t]*(?:[:：]|\n)\s*/, ''));
  const redundant = brief && (brief === expanded || (Array.from(summary).length <= 100 && brief.includes(expanded)));
  return `<div class="asset-detail-sections">
    ${summary ? `<section class="asset-detail-section"><h3>简介</h3><p>${escape(summary)}</p></section>` : ''}
    ${detail && expanded && !redundant ? `<section class="asset-detail-section"><h3>详情</h3><div class="asset-detail-text">${escape(detail)}</div></section>` : ''}
    ${prompt ? `<section class="asset-detail-section"><div class="asset-detail-prompt-head"><h3>Prompt</h3><button type="button" class="button button-secondary" data-action="copy-asset-prompt" data-id="${escape(asset.id)}">一键复制</button></div><div class="asset-detail-text" data-prompt-body>${escape(prompt)}</div></section>` : ''}
  </div>`;
}
