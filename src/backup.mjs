import { id, now, Problem, tables, hash } from './store.mjs';
import { audit, content, makeAsset, MAX_ASSISTANT_REPLY, sanitizeSettings, str, validTime, writeVersion } from './domain.mjs';
import { decodeOriginalImage } from './source-media.mjs';
import { linkProfile, websiteCategories } from './saved-links.mjs';
import { sourceUrl } from './source-url.mjs';
import { validateSelector } from './capture-document.mjs';
import { onboardingId } from './onboarding.mjs';

export const MAX_BACKUP_SIZE = 50 * 1024 * 1024;
const MAX_ROWS = 20000;
const secretNames = /^(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|password|secret)$/i;

function withoutSecrets(value) {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !secretNames.test(key)).map(([key, item]) => [key, withoutSecrets(item)]));
}

function fail(message) { throw new Problem(400, `备份无效：${message}`); }
function key(value, name = '标识') { return str(value, 100, name, { required: true }); }
function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label}格式错误`);
  key(value.id);
  return value;
}
function enumValue(value, values, label) { if (!values.includes(value)) fail(`${label}状态无效`); }
function list(value, label) {
  if (!Array.isArray(value) || value.length > 1000 || value.some(item => typeof item !== 'string' || !item || item.length > 100)) fail(`${label}格式无效`);
  return value;
}
function url(value) {
  if (!value) return;
  str(value, 5000, '来源链接');
  let parsed;
  try { parsed = new URL(value); } catch { fail('来源链接格式错误'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) fail('来源链接协议或凭据无效');
}

function validateRows(data) {
  if (!data || data.format !== 'promptspace-backup' || data.schema !== 1 || !data.tables || typeof data.tables !== 'object' || Array.isArray(data.tables)) fail('文件格式或版本不支持');
  let encoded;
  try { encoded = JSON.stringify(data); } catch { fail('文件无法解析'); }
  if (new TextEncoder().encode(encoded).length > MAX_BACKUP_SIZE) fail('文件超过 50 MB');
  if (Object.keys(data.tables).some(table => !tables.includes(table))) fail('包含未知数据表');
  let total = 0;
  const result = {};
  for (const table of tables) {
    const rows = data.tables[table] ?? (['saved_links','assistant_records','capture_rules'].includes(table) ? [] : undefined);
    if (!Array.isArray(rows)) fail(`${table} 数据缺失`);
    total += rows.length;
    if (total > MAX_ROWS) fail('记录数量过多');
    const seen = new Set();
    result[table] = rows.map(row => {
      record(row, table);
      if (seen.has(row.id)) fail(`${table} 存在重复标识`);
      seen.add(row.id);
      if (JSON.stringify(row).length > 16 * 1024 * 1024) fail(`${table} 单条记录过大`);
      return withoutSecrets(row);
    });
  }
  return result;
}

function requireRef(set, value, label) { if (!set.has(value)) fail(`${label}引用不存在`); }

function validateFile(item) {
  str(item.name, 175, '附件名称', { required: true });
  if (/[\\/\r\n]/.test(item.name)) fail('附件名称无效');
  if (!['image/png','image/jpeg','image/webp','image/gif','text/plain','text/markdown','application/pdf','application/json'].includes(item.type)) fail('附件类型不支持');
  if (typeof item.data !== 'string' || item.data.length < 4 || item.data.length % 4 !== 0 || item.data.length > 1365340 || !/^[A-Za-z0-9+/]*={0,2}$/.test(item.data)) fail('附件内容无效');
  let binary;
  try { binary = atob(item.data); } catch { fail('附件编码无效'); }
  if (binary.length > 1024 * 1024 || btoa(binary) !== item.data) fail('附件大小或编码无效');
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const start = [...bytes.slice(0, 12)];
  const marker = binary.slice(0, 12);
  const magic = {
    'image/png': start.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10',
    'image/jpeg': start.slice(0, 3).join(',') === '255,216,255',
    'image/gif': /^GIF8[79]a/.test(marker),
    'image/webp': marker.slice(0, 4) === 'RIFF' && marker.slice(8, 12) === 'WEBP',
    'application/pdf': marker.startsWith('%PDF-'),
  };
  if (Object.hasOwn(magic, item.type) && !magic[item.type]) fail('附件内容与类型不符');
  if (item.type.startsWith('text/') || item.type === 'application/json') {
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { fail('文本附件不是有效 UTF-8'); }
  }
}

async function validateState(state) {
  const sets = Object.fromEntries(tables.map(table => [table, new Set(state[table].map(row => row.id))]));
  const versions = new Map();
  const byVersion = new Map();
  const urls = new Set();
  const files = new Map(state.files.map(file=>[file.id,file]));
  function validatePromptSources(asset) {
    if (!asset.promptSource && asset.promptVariants === undefined) return;
    const variants = asset.promptVariants ?? [];
    if (!Array.isArray(variants) || variants.length > 32) fail('Prompt 来源版本列表无效');
    const primary = asset.promptSource ?? {sourceId:asset.sourceIds?.[0],entry:asset.sourceEntry ?? null};
    const identities = new Set();
    for (const [index,item] of [primary,...variants].entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) fail('Prompt 来源信息无效');
      if (item.sourceId !== null) {
        requireRef(sets.sources,item.sourceId,'Prompt 来源');
        if (!asset.sourceIds?.includes(item.sourceId)) fail('Prompt 来源与资产不一致');
      } else if (index) fail('Prompt 版本缺少来源');
      if (item.entry !== null && (!Number.isSafeInteger(item.entry) || item.entry<1 || item.entry>9999)) fail('Prompt 来源条目无效');
      const identity = JSON.stringify([item.sourceId,item.entry]);
      if (identities.has(identity)) fail('Prompt 来源条目重复');
      identities.add(identity);
      str(item.title,180,'来源标题');
      str(item.origin,30,'Prompt 来源标记');
      if (index) {
        str(item.body,12000,'来源 Prompt');
        str(item.details,18000,'来源详情');
        str(item.summary,1400,'来源简介');
        str(item.caption,500,'来源配图说明');
        if (item.cover && (!/^\/api\/files\/[a-z0-9-]+$/i.test(item.cover) ||
          files.get(item.cover.split('/').at(-1))?.sourceId !== item.sourceId)) fail('Prompt 来源配图无效');
      }
    }
  }
  const savedURLs = new Set();
  for (const item of state.saved_links) {
    if (item.kind === 'website') {
      str(item.title,180,'网址名称',{required:true});
      str(item.description,400,'网站简介');
      enumValue(item.category,websiteCategories,'网站用途');
      list(item.tags,'网站标签');
      if (sourceUrl(item.url).canonical !== item.canonical || savedURLs.has('website:'+item.canonical)) fail('收藏网址标识无效或重复');
      savedURLs.add('website:'+item.canonical);
    } else if (item.kind === 'author') {
      str(item.name,160,'作者名称',{required:true});
      for (const source of list(item.sourceIds,'作者资料')) requireRef(sets.sources,source,'作者资料');
      if (!Array.isArray(item.profiles) || item.profiles.length > 24) fail('作者主页列表无效');
      for (const profile of item.profiles) {
        if (!profile || linkProfile(profile.url).canonical !== profile.canonical ||
          savedURLs.has('author:'+profile.canonical)) fail('作者主页无效或重复');
        str(profile.platform,200,'主页平台',{required:true});
        savedURLs.add('author:'+profile.canonical);
      }
    } else fail('收藏类型无效');
    if (!validTime(item.createdAt) || !validTime(item.updatedAt)) fail('收藏时间无效');
  }
  for (const item of state.collections) {
    str(item.name, 100, '合集名称', { required: true });
    str(item.description, 400, '合集说明');
    if (item.parentId) requireRef(sets.collections, item.parentId, '合集上级');
    enumValue(item.color, ['violet','clay','moss'], '合集颜色');
  }
  const collectionMap = new Map(state.collections.map(item => [item.id, item]));
  for (const item of state.collections) {
    const seen = new Set([item.id]);
    let parent = item.parentId;
    while (parent) {
      if (seen.has(parent)) fail('合集上级包含循环');
      seen.add(parent);
      parent = collectionMap.get(parent)?.parentId;
    }
  }
  for (const item of state.sources) {
    str(item.title, 300, '来源标题');
    str(item.text, 1000000, '来源正文', { preserve: true });
    url(item.url); url(item.canonicalUrl); url(item.authorUrl);
    if (item.contentBlocks !== undefined) {
      if (!Array.isArray(item.contentBlocks) || item.contentBlocks.length>12000) fail('原文结构无效');
      for (const block of item.contentBlocks) {
        if (!block || typeof block.kind!=='string' || !Number.isSafeInteger(block.start) || !Number.isSafeInteger(block.end) ||
          block.start<0 || block.end<block.start || block.end>(item.text?.length ?? 0)) fail('原文结构位置无效');
      }
    }
    if (item.files !== undefined) {
      if (!Array.isArray(item.files) || item.files.length > 100) fail('来源附件列表无效');
      const originalOrders = new Set();
      for (const file of item.files) {
        if (!file || typeof file !== 'object') fail('来源附件格式无效');
        requireRef(sets.files, file.id, '来源附件');
        const stored = files.get(file.id);
        if (stored.sourceId !== item.id || stored.name !== file.name || stored.type !== file.type) fail('来源附件信息不一致');
        if (file.kind==='original') {
          if (stored.kind!=='original' || stored.order!==file.order || stored.entry!==file.entry || stored.digest!==file.digest ||
              !Number.isSafeInteger(file.order) || file.order<1 || file.order>10000 ||
              (file.entry!==null && (!Number.isSafeInteger(file.entry) || file.entry<1 || file.entry>10000)) ||
              originalOrders.has(file.order)) fail('原图顺序或信息无效');
          originalOrders.add(file.order);
        } else if (stored.kind==='original' || stored.kind==='article-image-part') fail('来源原图信息不一致');
      }
    }
    if (item.canonicalUrl && urls.has(item.canonicalUrl)) fail('来源链接重复');
    if (item.canonicalUrl) urls.add(item.canonicalUrl);
  }
  for (const item of state.assets) {
    content(item);
    key(item.versionId, '版本标识');
    if (!Number.isSafeInteger(item.version) || item.version < 1 || item.version > state.versions.length) fail('资产版本无效');
    enumValue(item.status, ['active', 'archived', 'trash'], '资产');
    if (typeof item.favorite !== 'boolean') fail('收藏状态无效');
    for (const ref of list(item.collectionIds, '资产合集')) requireRef(sets.collections, ref, '资产合集');
    for (const ref of list(item.sourceIds, '资产来源')) requireRef(sets.sources, ref, '资产来源');
    validatePromptSources(item);
    for (const date of [item.createdAt, item.updatedAt]) if (!validTime(date)) fail('资产时间无效');
    if (item.cover?.startsWith('/api/files/')) {
      const fileId = item.cover.slice('/api/files/'.length);
      requireRef(sets.files, fileId, '资产封面');
      if (!/^image\/(png|jpeg|webp|gif)$/.test(state.files.find(file => file.id === fileId).type)) fail('资产封面不是图片');
    }
  }
  for (const item of state.versions) {
    requireRef(sets.assets, item.assetId, '版本资产');
    if (!Number.isSafeInteger(item.n) || item.n < 1 || !validTime(item.createdAt)) fail('版本编号或时间无效');
    if (!item.snapshot || item.snapshot.id !== item.assetId || item.snapshot.versionId !== item.id || item.snapshot.version !== item.n) fail('版本快照无效');
    content(item.snapshot);
    validatePromptSources(item.snapshot);
    const identity = `${item.assetId}\0${item.n}`;
    if (versions.has(identity)) fail('资产版本号重复');
    versions.set(identity, item.id);
    byVersion.set(item.id, item);
  }
  for (const item of state.assets) {
    const current = byVersion.get(item.versionId);
    if (!current || current.assetId !== item.id || current.n !== item.version) fail('资产当前版本不存在');
    if (JSON.stringify(content(current.snapshot)) !== JSON.stringify(content(item))) fail('当前资产与版本快照内容不一致');
    for (const field of ['promptSource','promptVariants']) {
      if (JSON.stringify(current.snapshot[field]) !== JSON.stringify(item[field])) fail('当前 Prompt 来源与版本快照不一致');
    }
    for (let number = 1; number <= item.version; number++) if (!versions.has(`${item.id}\0${number}`)) fail('资产版本历史不完整');
  }
  const hashes = new Set();
  for (const item of state.source_snapshots) {
    requireRef(sets.sources, item.sourceId, '来源快照');
    str(item.contentHash, 128, '来源哈希', { required: true });
    const identity = `${item.sourceId}\0${item.contentHash}`;
    if (hashes.has(identity)) fail('来源快照重复');
    hashes.add(identity);
  }
  const usedParts = new Set();
  for (const item of state.files) {
    requireRef(sets.sources, item.sourceId, '附件来源');
    if (item.kind === 'article-image-part') continue;
    if (item.kind === 'original' && item.partIds !== undefined) {
      str(item.name,175,'附件名称',{required:true});
      if (/[\\/\r\n]/.test(item.name) || !Array.isArray(item.partIds) || !item.partIds.length || item.partIds.length>8 ||
          !Number.isSafeInteger(item.size) || item.size<1 || item.size>5*1024*1024 ||
          typeof item.digest!=='string' || !/^[a-f0-9]{64}$/.test(item.digest) || item.data!==undefined) fail('原图分块信息无效');
      const data = item.partIds.map((partId,index)=>{
        const part = files.get(partId);
        if (!part || usedParts.has(partId) || part.kind!=='article-image-part' || part.type!=='application/x-promptspace-image-part' ||
            part.partOf!==item.id || part.sourceId!==item.sourceId || part.index!==index ||
            typeof part.data!=='string' || !part.data.length || part.data.length>960000 || part.data.length%4!==0 ||
            !/^[A-Za-z0-9+/]*={0,2}$/.test(part.data)) fail('原图分块无效');
        usedParts.add(partId);
        return part.data;
      }).join('');
      let bytes;
      try { bytes=decodeOriginalImage(data,item.type); } catch { fail('原图内容无效'); }
      if (bytes.length!==item.size || await hash(data)!==item.digest) fail('原图内容校验失败');
    } else {
      validateFile(item);
      if (item.kind==='original' && (typeof item.digest!=='string' || await hash(item.data)!==item.digest)) fail('原图内容校验失败');
    }
  }
  if (state.files.some(item=>item.kind==='article-image-part' && !usedParts.has(item.id))) fail('存在未关联的原图分块');
  for (const item of state.jobs) {
    requireRef(sets.sources, item.sourceId, '任务来源');
    enumValue(item.state, ['queued','running','done','failed','cancelled','waiting','paused'], '任务');
    if (!validTime(item.createdAt) || !validTime(item.updatedAt) || !Array.isArray(item.steps) || item.steps.length > 1000 || !Number.isSafeInteger(item.attempts) || item.attempts < 0) fail('任务记录格式无效');
  }
  for (const item of state.proposals) {
    if (item.sourceId) requireRef(sets.sources, item.sourceId, '提案来源');
    if (item.targetId) requireRef(sets.assets, item.targetId, '提案目标');
    if (item.baseVersionId) requireRef(sets.versions, item.baseVersionId, '提案基准版本');
    enumValue(item.status, ['pending','approved','rejected'], '提案');
    enumValue(item.kind, ['create','update','link','merge'], '提案类型');
    if (!item.draft || typeof item.draft !== 'object') fail('提案草稿无效');
    content(item.draft);
  }
  for (const item of state.embeddings) {
    requireRef(sets.assets, item.id, '向量资产');
    requireRef(sets.versions, item.versionId, '向量版本');
    if (byVersion.get(item.versionId).assetId !== item.id) fail('向量与资产版本不匹配');
    str(item.model, 120, '向量模型', { required: true });
    if (!Array.isArray(item.values) || !item.values.length || item.values.length > 48 || item.values.some(vector => !Array.isArray(vector) || !vector.length || vector.length > 8192 || vector.some(value => !Number.isFinite(value)))) fail('向量数据无效');
    if (item.values.some(vector => vector.length !== item.values[0].length)) fail('向量维度不一致');
  }
  for (const item of state.runs) {
    requireRef(sets.assets, item.assetId, '测试记录资产');
    requireRef(sets.versions, item.versionId, '测试记录版本');
    if (byVersion.get(item.versionId).assetId !== item.assetId) fail('测试记录与资产版本不匹配');
    str(item.input, 100000, '测试输入', { preserve: true });
    str(item.output, 200000, '测试输出', { preserve: true });
    str(item.model, 120, '测试模型', { required: true });
    if (!validTime(item.createdAt)) fail('测试记录时间无效');
  }
  for (const item of state.compositions) {
    str(item.title, 180, '组合标题', { required: true });
    for (const assetId of list(item.assetIds, '组合资产')) requireRef(sets.assets, assetId, '组合资产');
  }
  for (const item of state.settings) {
    if (item.id.startsWith('link-recognition-')) continue;
    if (item.id !== 'workspace') fail('设置标识无效');
    sanitizeSettings(item);
  }
  const assistant = new Map(state.assistant_records.map(row=>[row.id,row]));
  for (const item of state.assistant_records) {
    enumValue(item.kind,['conversation','message','task','notification'],'助手记录');
    if (!validTime(item.createdAt)) fail('助手记录时间无效');
    if (item.kind==='conversation') {
      str(item.title,120,'会话名称',{required:true});
      continue;
    }
    if (assistant.get(item.conversationId)?.kind!=='conversation') fail('助手会话引用无效');
    if (item.kind==='message') {
      enumValue(item.role,['user','assistant'],'消息角色');
      str(item.text,item.role==='assistant'?MAX_ASSISTANT_REPLY:8000,'助手消息');
    } else if (item.kind==='task') {
      enumValue(item.state,['queued','running','done','failed','cancelled','waiting'],'助手任务');
      if (assistant.get(item.messageId)?.conversationId!==item.conversationId || !Array.isArray(item.steps) || item.steps.length>100) fail('助手任务消息或阶段无效');
    } else if (assistant.get(item.taskId)?.conversationId!==item.conversationId) fail('助手通知任务无效');
  }
  for (const item of state.capture_rules) {
    str(item.name,160,'网站采集规则名称',{required:true});
    str(item.domain,253,'网站采集规则域名',{required:true});
    str(item.pathPrefix,500,'网站采集规则路径',{required:true});
    if (!/^[a-z0-9.-]+$/i.test(item.domain) || !item.pathPrefix.startsWith('/') ||
      !Array.isArray(item.versions) || !item.versions.length || item.versions.length>100) fail('网站采集规则格式无效');
    for (const version of item.versions) {
      key(version.id);
      validateSelector(version.rule?.contentSelector,true);
      for (const field of ['titleSelector','authorSelector','dateSelector']) validateSelector(version.rule[field]);
    }
    if (item.activeVersion && !item.versions.some(version=>version.id===item.activeVersion)) fail('采集规则版本无效');
  }
}

export async function makeBackup(store) {
  const rows = await store.snapshot();
  const data = Object.fromEntries(tables.map(table => [table, rows[table].map(withoutSecrets)]));
  data.settings = data.settings.filter(item=>item.id!==onboardingId && !item.id.startsWith('link-recognition-')).map(item => sanitizeSettings(item));
  data.jobs = data.jobs.map(({checkpoints,...job})=>job);
  const backup = { format: 'promptspace-backup', schema: 1, exportedAt: now(), tables: data };
  if (new TextEncoder().encode(JSON.stringify(backup)).length > MAX_BACKUP_SIZE) {
    throw new Problem(413, '数据超过网页备份的 50 MiB 上限。本地版可在关闭程序后备份 SQLite 数据文件。');
  }
  return backup;
}

export async function restoreBackup(store, document, { replace = false } = {}) {
  if (typeof replace !== 'boolean') fail('覆盖选项无效');
  const incoming = validateRows(document);
  // Restored tasks require an explicit retry so importing cannot trigger network access.
  incoming.jobs = incoming.jobs.map(({checkpoints,...job}) => ['queued','running'].includes(job.state) ?
    { ...job, state:'cancelled', attemptId:null, error:'从备份恢复，需手动重试' } : job);
  incoming.assistant_records = incoming.assistant_records.map(item=>item.kind==='task' && ['queued','running'].includes(item.state)
    ? {...item,state:'failed',attempt:null,error:'从备份恢复，可手动重试。',updatedAt:now()} : item);
  incoming.capture_rules = incoming.capture_rules.map(item=>({...item,enabled:false,activeVersion:null,tests:[]}));
  incoming.audit = incoming.audit.map(item=>({...item,imported:true}));
  incoming.usage = incoming.usage.map(item=>({...item,imported:true}));
  incoming.settings = incoming.settings.filter(item=>!item.id.startsWith('link-recognition-')).map(item => sanitizeSettings(item));
  return store.mutate(async () => {
    const existing = replace ? Object.fromEntries(tables.map(table => [table, []])) :
      await store.snapshot();
    existing.settings = existing.settings.filter(item => item.id !== onboardingId);
    const additions = {};
    const combined = {};
    for (const table of tables) {
      const present = new Set(existing[table].map(row => row.id));
      additions[table] = incoming[table].filter(row => !present.has(row.id));
      combined[table] = [...existing[table], ...additions[table]];
    }
    await validateState(combined);
    const ops = [];
    if (replace) for (const table of [...tables].reverse()) {
      ops.push(store.remove(table,undefined,table==='settings' ? {exceptId:onboardingId} : undefined));
    }
    for (const table of tables) for (const row of additions[table]) ops.push(store.put(table, row, true));
    const imported = Object.fromEntries(tables.map(table => [table, additions[table].length]));
    const skipped = Object.fromEntries(tables.map(table => [table, incoming[table].length - additions[table].length]));
    ops.push(audit(store, 'backup.restore', 'workspace', { replace, imported }));
    return { value: { imported, skipped, replaced: replace }, ops };
  });
}

function encode(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function decode(value) {
  try {
    const binary = atob(value);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0))));
  } catch { fail('Markdown 资产元数据无效'); }
}

export async function exportMarkdown(store) {
  const assets = (await store.all('assets')).filter(asset => asset.status !== 'trash');
  const drafts = assets.map(asset => content(asset));
  const bundle = id();
  const visible = drafts.map(draft => {
    const { body, ...metadata } = draft;
    return `<!-- promptspace-item:${bundle}:${encode(metadata)} -->\n# ${draft.title.replace(/[\r\n]/g, ' ')}\n\n${body}\n<!-- promptspace-end:${bundle} -->\n`;
  }).join('');
  return `<!-- promptspace-bundle:${bundle} -->\n${visible}`;
}

export async function importMarkdown(store, markdown) {
  str(markdown, 5 * 1024 * 1024, 'Markdown', { required: true, preserve: true });
  const header = markdown.match(/^<!-- promptspace-bundle:([a-f0-9-]{36}) -->\r?\n/i);
  let drafts;
  if (header) {
    const pattern = new RegExp(`<!-- promptspace-item:${header[1]}:([A-Za-z0-9+/]+={0,2}) -->\\r?\\n# ([^\\r\\n]*)\\r?\\n\\r?\\n([\\s\\S]*?)\\r?\\n<!-- promptspace-end:${header[1]} -->\\r?\\n`, 'gy');
    pattern.lastIndex = header[0].length;
    drafts = [];
    let cursor = header[0].length;
    let match;
    while ((match = pattern.exec(markdown))) {
      const metadata = decode(match[1]);
      const originalHeading = String(metadata.title ?? '').replace(/[\r\n]/g, ' ');
      const title = match[2] === originalHeading ? metadata.title : match[2];
      drafts.push(content({ ...metadata, title, body: match[3] }));
      if (drafts.length > 500) fail('Markdown 资产数量过多');
      cursor = pattern.lastIndex;
    }
    if (cursor !== markdown.length) fail('Markdown 内容结构无效');
  }
  else {
    const firstHeading = markdown.match(/^#\s+(.+)$/m)?.[1];
    drafts = [content({ title: firstHeading?.trim().slice(0, 180) || '导入的 Markdown', type: 'prompt', body: markdown })];
  }
  return store.mutate(async () => {
    const assets = drafts.map(draft => makeAsset(draft));
    const ops = assets.flatMap(asset => writeVersion(store, asset, '用户', '导入 Markdown'));
    ops.push(audit(store, 'markdown.import', 'workspace', { count: assets.length }));
    return { value: { imported: assets.length, assets }, ops };
  });
}
