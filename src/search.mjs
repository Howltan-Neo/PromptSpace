const FIELD_WEIGHTS = {
  title: 8,
  tags: 6,
  category: 4,
  assetType: 2.8,
  summary: 3.2,
  useCase: 3.2,
  body: 1.3,
  sourceTitle: 2.6,
  sourceAuthor: 1.8,
  sourceUrl: 1.2,
  sourceType: 2.2,
  sourceDate: 1.5,
};

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
const WORD_OR_CJK = /[\p{L}\p{N}_]+/gu;

const TERM_EXPANSIONS = [
  [/多代理|多代里|多智能体|multi[- ]?agent|subagent/iu, ['多代理', '多智能体', '任务拆分', '委派', '协作', 'agent', 'agents', 'multi', 'orchestration', 'delegate']],
  [/网页|网站|界面|ui|frontend|front[- ]?end/iu, ['界面', '视觉设计', '响应式', '用户体验', 'ui', 'ux', 'frontend']],
  [/读懂|论文|研究|paper|research|academic/iu, ['论文阅读', '研究分析', '证据', '方法', '结论', 'paper', 'research']],
  [/建筑|海报|architecture|poster/iu, ['建筑', '视觉', '排版', '海报', 'architecture', 'poster', 'composition']],
  [/code review|代码审查|代码评审/iu, ['代码审查', '代码评审', 'code review', 'review', 'pull request']],
  [/拆任务|规划|分解任务|task planning/iu, ['任务规划', '任务拆分', '分解', '计划', 'delegate', 'planning']],
  [/自然语言|模糊|语义|intent|meaning/iu, ['用途', '意图', '语义', 'natural language', 'semantic']],
  [/帖子|推文|tweet|social post/iu, ['帖子', '推文', 'post', 'tweet', 'social']],
];

function toText(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join(' ');
  if (typeof value === 'object') {
    return Object.values(value).map(toText).filter(Boolean).join(' ');
  }
  return String(value);
}

function normalized(value) {
  return toText(value).normalize('NFKC').toLocaleLowerCase().replace(/[’‘]/gu, "'").replace(/[^\p{L}\p{N}_]+/gu, ' ').trim();
}

function tokenize(value) {
  const text = normalized(value);
  const words = text.match(WORD_OR_CJK) ?? [];
  const result = new Set(words.filter((word) => !/^\d+$/u.test(word)));
  for (const word of words) {
    if (!CJK.test(word)) continue;
    if ([...word].length === 1) result.add(word);
    const chars = [...word];
    for (let index = 0; index < chars.length - 1; index += 1) {
      result.add(chars[index] + chars[index + 1]);
    }
    if (chars.length > 4) {
      for (let index = 0; index < chars.length - 2; index += 1) {
        result.add(chars.slice(index, index + 3).join(''));
      }
    }
  }
  return [...result];
}

function collectFields(asset) {
  const sources = asset.sources ?? asset.source ?? asset.references ?? [];
  const sourceRecords = Array.isArray(sources) ? sources : [sources];
  const tags = [...(asset.tags ?? []), ...(asset.tagAliases ?? [])];
  const useCase = [asset.useCase, asset.usage, asset.scenario, asset.purpose].filter(Boolean);
  const sourceTitle = sourceRecords.flatMap((source) => [source?.title, source?.name]).filter(Boolean);
  const sourceAuthor = sourceRecords.map((source) => source?.author).filter(Boolean);
  const sourceUrl = sourceRecords.map((source) => source?.url).filter(Boolean);
  const sourceType = [asset.sourceType, asset.sourceCategory, ...sourceRecords.map((source) => [source?.type, source?.sourceType, source?.category]), asset.sourceIds].filter(Boolean);
  const sourceDate = [asset.savedAt, asset.createdAt, asset.usedAt, ...sourceRecords.map((source) => source?.savedAt ?? source?.createdAt ?? source?.capturedAt)].filter(Boolean);
  const fields = {
    title: toText(asset.title),
    tags: toText(tags),
    category: toText(asset.category),
    assetType: toText(asset.type),
    summary: toText(asset.summary),
    useCase: toText(useCase),
    body: toText([asset.body,asset.details,asset.content,...(asset.promptVariants ?? []).flatMap(item=>[item.body,item.details,item.summary])]),
    sourceTitle: toText(sourceTitle),
    sourceAuthor: toText(sourceAuthor),
    sourceUrl: toText(sourceUrl),
    sourceType: toText(sourceType),
    sourceDate: toText(sourceDate),
  };
  return { fields, sourceRecords };
}

function queryTokens(query, aliases) {
  const correctedQuery = toText(query).replace(/\bmultii(?=\s*-?\s*agent)/giu, 'multi');
  const tokens = new Set(tokenize(correctedQuery));
  for (const expansion of TERM_EXPANSIONS) {
    if (expansion[0].test(correctedQuery)) expansion[1].forEach((term) => tokenize(term).forEach((token) => tokens.add(token)));
  }
  if (aliases && typeof aliases === 'object') {
    for (const [name, values] of Object.entries(aliases)) {
      const synonyms = Array.isArray(values) ? values : [values];
      if (normalized(query).includes(normalized(name))) {
        for (const synonym of synonyms) tokenize(synonym).forEach((token) => tokens.add(token));
      }
    }
  }
  return [...tokens];
}

function editDistance(left, right) {
  const a = [...left];
  const b = [...right];
  if (Math.abs(a.length - b.length) > 1) return Math.max(a.length, b.length);
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  let beforePrevious = null;
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1));
      if (row > 1 && column > 1 && a[row - 1] === b[column - 2] && a[row - 2] === b[column - 1]) {
        current[column] = Math.min(current[column], beforePrevious[column - 2] + 1);
      }
    }
    beforePrevious = previous;
    previous = current;
  }
  return previous[b.length];
}

function fuzzyTermScore(queryTerm, textTokens, wholeText) {
  if (textTokens.includes(queryTerm)) return 1;
  if (queryTerm.length < 4 || CJK.test(queryTerm)) {
    if (queryTerm.length > 1 && wholeText.includes(queryTerm)) return 0.82;
    if (CJK.test(queryTerm)) {
      const queryChars = new Set([...queryTerm]);
      const textChars = new Set([...wholeText]);
      const shared = [...queryChars].filter((char) => textChars.has(char)).length;
      if (shared === queryChars.size && shared >= 2) return 0.62;
      return 0;
    }
    return 0;
  }
  let best = 0;
  for (const candidate of textTokens) {
    if (CJK.test(candidate) || Math.abs(candidate.length - queryTerm.length) > 1) continue;
    const distance = editDistance(queryTerm, candidate);
    if (distance <= 1) best = Math.max(best, 0.68);
  }
  return best;
}

function excerptFor(fieldText, queryTerm, limit = 190) {
  const text = toText(fieldText).replace(/\s+/gu, ' ').trim();
  if (text.length <= limit) return text;
  const index = normalized(text).indexOf(normalized(queryTerm));
  const start = Math.max(0, Math.min(index < 0 ? 0 : index - 48, text.length - limit));
  return `${start > 0 ? '…' : ''}${text.slice(start, start + limit)}${start + limit < text.length ? '…' : ''}`;
}

function fieldRank(asset, tokens, phrase, options, mode) {
  const { fields } = collectFields(asset);
  const normalizedPhrase = normalized(phrase);
  const matches = [];
  let score = 0;
  let exactScore = 0;
  let recentlyMatched = false;
  const postQuery = /(?:帖子|推文|tweet|social post)/iu.test(phrase);
  for (const [field, rawValue] of Object.entries(fields)) {
    const text = normalized(rawValue);
    if (!text) continue;
    const fieldTokens = tokenize(rawValue);
    const weight = field === 'sourceType' && postQuery ? 5.8 : FIELD_WEIGHTS[field];
    const hitTerms = [];
    for (const token of tokens) {
      const similarity = mode === 'exact' ? (fieldTokens.includes(token) ? 1 : 0) : fuzzyTermScore(token, fieldTokens, text);
      if (!similarity) continue;
      hitTerms.push(token);
      score += similarity * weight * (tokenize(rawValue).filter((item) => item === token).length > 1 ? 1.1 : 1);
    }
    if (!hitTerms.length) continue;
    if (normalizedPhrase && text.includes(normalizedPhrase)) {
      exactScore += field === 'title' ? 14 : field === 'tags' ? 9 : 6;
      score += field === 'title' ? 12 : field === 'tags' ? 8 : 4;
    }
    matches.push({ field, text: rawValue, terms: [...new Set(hitTerms)] });
  }

  if (options.freshness) {
    const { sourceRecords } = collectFields(asset);
    const preferUsage = options.freshness === 'used';
    const savedAt = preferUsage
      ? asset.usedAt
      : asset.savedAt ?? asset.createdAt ?? sourceRecords.find((source) => source?.savedAt || source?.createdAt || source?.capturedAt)?.savedAt ?? sourceRecords.find((source) => source?.createdAt || source?.capturedAt)?.createdAt;
    const stamp = savedAt ? new Date(savedAt).getTime() : NaN;
    const now = new Date(options.now).getTime();
    const withinWindow = options.freshness === 'used' ? 30 * 24 * 60 * 60 * 1000 : options.freshness;
    recentlyMatched = Number.isFinite(stamp) && Number.isFinite(now) && stamp <= now && now - stamp <= withinWindow;
    if (recentlyMatched) score += 3;
  }

  const primary = matches.sort((left, right) => {
    const leftWeight = left.field === 'sourceType' && postQuery ? 5.8 : FIELD_WEIGHTS[left.field] ?? 1;
    const rightWeight = right.field === 'sourceType' && postQuery ? 5.8 : FIELD_WEIGHTS[right.field] ?? 1;
    return rightWeight - leftWeight;
  })[0];
  return { score, exactScore, primary, matches, recentlyMatched };
}

function vectorValues(entry) {
  if (Array.isArray(entry)) {
    if (entry.every((value) => typeof value === 'number')) return [entry];
    return entry.filter((vector) => Array.isArray(vector) && vector.every((value) => typeof value === 'number'));
  }
  if (Array.isArray(entry?.values)) {
    if (entry.values.every((value) => typeof value === 'number')) return [entry.values];
    return entry.values.filter((vector) => Array.isArray(vector) && vector.every((value) => typeof value === 'number'));
  }
  return [];
}

export function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || left.length === 0) return null;
  let dotProduct = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index += 1) {
    if (!Number.isFinite(left[index]) || !Number.isFinite(right[index])) return null;
    dotProduct += left[index] * right[index];
    leftMagnitude += left[index] ** 2;
    rightMagnitude += right[index] ** 2;
  }
  if (leftMagnitude === 0 || rightMagnitude === 0) return null;
  return dotProduct / Math.sqrt(leftMagnitude * rightMagnitude);
}

export function chunkText(input, { maxTokens = 480, overlap = 64 } = {}) {
  const text = toText(input).trim();
  const wordLimit = Math.max(1, Math.floor(maxTokens));
  const overlapSize = Math.max(0, Math.min(wordLimit - 1, Math.floor(overlap)));
  if (!text) return [];
  const pieces = text.match(/\p{L}[\p{L}\p{N}_'-]*|\p{N}+|[^\s]/gu) ?? [];
  const chunks = [];
  const step = Math.max(1, wordLimit - overlapSize);
  for (let start = 0; start < pieces.length; start += step) {
    const slice = pieces.slice(start, start + wordLimit);
    if (!slice.length) break;
    chunks.push({ index: chunks.length, text: slice.join(' ') });
    if (start + wordLimit >= pieces.length) break;
  }
  return chunks;
}

function mapVectorEntry(vectors, id) {
  if (vectors instanceof Map) return vectors.get(id);
  return vectors?.[id];
}

function lexicalReason(primary, terms) {
  const fieldLabels = {
    title: '标题', tags: '标签', category: '分类', summary: '摘要', useCase: '用途', body: '正文',
    sourceTitle: '来源标题', sourceAuthor: '来源作者', sourceUrl: '来源链接', sourceType: '来源类型', sourceDate: '收藏时间',
  };
  const label = fieldLabels[primary.field] ?? primary.field;
  const hits = terms.slice(0, 3).join('、');
  return `${label}包含“${hits}”`;
}

/**
 * Search saved assets with explainable lexical, typo-tolerant, and vector rankers.
 * For vector mode, queryVector and vectors must both be supplied.
 */
export function searchAssets(assets, query, {
  mode = 'hybrid', vectors,
  queryVector,
  aliases,
  now = new Date(),
  limit = 20,
} = {}) {
  const validModes = new Set(['hybrid', 'exact', 'fuzzy', 'semantic']);
  if (!validModes.has(mode)) throw new TypeError(`Unknown search mode: ${mode}`);
  const normalizedQuery = normalized(query);
  const queryTerms = queryTokens(query, aliases);
  if (mode === 'semantic') {
    if (!Array.isArray(queryVector) || queryVector.length === 0 || !vectors) return [];
    const ranked = (assets ?? []).flatMap((asset) => {
      const chunkVectors = vectorValues(mapVectorEntry(vectors, asset.id));
      const similarities = chunkVectors.map((vector) => cosineSimilarity(queryVector, vector)).filter(Number.isFinite);
      if (!similarities.length) return [];
      const similarity = Math.max(...similarities);
      return [{ id: asset.id, score: similarity, reason: '语义向量匹配', field: 'embedding', excerpt: toText(asset.summary || asset.body).slice(0, 190), terms: [] }];
    });
    return ranked.sort((left, right) => right.score - left.score).slice(0, Math.max(0, limit));
  }
  if (!normalizedQuery || !queryTerms.length) return [];

  const isRecentQuery = /(?:前几天|最近|刚刚|昨天|近期|recent|last few days|yesterday)/iu.test(query);
  const freshnessWindow = isRecentQuery ? (/(?:昨天|yesterday)/iu.test(query) ? 48 : 7 * 24) * 60 * 60 * 1000 : 0;
  const freshnessMode = /(?:用过|使用过|used|last used)/iu.test(query) ? 'used' : freshnessWindow;
  const rows = (assets ?? []).map((asset, index) => {
    const match = fieldRank(asset, queryTerms, query, { now, freshness: freshnessMode }, mode);
    if (!match.primary || match.score <= 0) return null;
    const terms = [...new Set(match.matches.flatMap((item) => item.terms))];
    return { asset, index, match, terms };
  }).filter(Boolean);

  const lexicalRank = [...rows].sort((left, right) => right.match.score - left.match.score || left.index - right.index);
  const fuzzyRows = [...rows].map((row) => ({ ...row, fuzzyScore: fieldRank(row.asset, queryTerms, query, { now, freshness: freshnessMode }, 'fuzzy').score }));
  const fuzzyRank = fuzzyRows.sort((left, right) => right.fuzzyScore - left.fuzzyScore || left.index - right.index);
  const exactRows = rows.filter((row) => row.match.exactScore > 0);
  const exactRank = exactRows.sort((left, right) => right.match.exactScore - left.match.exactScore || left.index - right.index);
  const lexicalPositions = new Map(lexicalRank.map((row, rank) => [row.asset.id, rank + 1]));
  const fuzzyPositions = new Map(fuzzyRank.map((row, rank) => [row.asset.id, rank + 1]));
  const exactPositions = new Map(exactRank.map((row, rank) => [row.asset.id, rank + 1]));
  const rrfConstant = 60;

  return rows.map(({ asset, match, terms }) => {
    const exactPosition = exactPositions.get(asset.id);
    const fusion = 1 / (rrfConstant + lexicalPositions.get(asset.id))
      + 0.7 / (rrfConstant + fuzzyPositions.get(asset.id))
      + (exactPosition ? 1.25 / (rrfConstant + exactPosition) : 0)
      + (match.recentlyMatched ? 0.02 : 0);
    const reason = lexicalReason(match.primary, match.primary.terms);
    return {
      id: asset.id,
      score: Math.round((fusion + match.score * 0.0001) * 1_000_000) / 1_000_000,
      reason,
      field: match.primary.field,
      excerpt: excerptFor(match.primary.text, match.primary.terms[0] ?? query),
      terms,
    };
  }).sort((left, right) => right.score - left.score).slice(0, Math.max(0, limit));
}
