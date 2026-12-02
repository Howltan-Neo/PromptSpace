import { id, now, Problem } from './store.mjs';
import { defaultSettings } from './seed.mjs';
import { applyDiff, diffLines } from './diff.mjs';

export const assetTypes = ['prompt','image','system','agent','skill','workflow','module','article'];
const fields = ['title','type','category','summary','body','details','tags','cover'];
const iso = /^\d{4}-\d\d-\d\dT/;
const own = (value, key) => Object.hasOwn(value, key);

export function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Problem(400, '需要 JSON 对象。');
  return value;
}

export function str(value, max, label, { required = false, preserve = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new Problem(400, label + '格式无效，长度上限 ' + max + ' 字。');
  }
  return preserve ? value : value.trim();
}

export function strings(value, count = 24, size = 60) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > count) throw new Problem(400, '列表长度或格式无效。');
  return [...new Set(value.map(item => str(item, size, '列表项', { required: true })))];
}

export function content(input, base = {}) {
  const data = { ...base, ...input };
  const type = data.type ?? 'prompt';
  if (!assetTypes.includes(type)) throw new Problem(400, '资产类型无效。');
  const cover = str(data.cover, 150, '封面');
  if (cover && !/^\/(?:media\/[a-z0-9_.-]+|api\/files\/[a-z0-9-]+)$/i.test(cover)) {
    throw new Problem(400, '请使用本地媒体或已上传的图片作为封面。');
  }
  return {
    title: str(data.title, 180, '标题', { required: true }), type, cover,
    category: str(data.category, 60, '分类'), summary: str(data.summary, 1400, '摘要'),
    body: str(data.body, type==='article'?160000:80000, '正文', { preserve: true }), tags: strings(data.tags),
    ...(data.details === undefined ? {} : {details:str(data.details,80000,'详情',{preserve:true})}),
  };
}

export async function requireRow(store, table, key) {
  const row = await store.get(table, key);
  if (!row) throw new Problem(404, '找不到该记录。');
  return row;
}

export function audit(store, action, subject, details = {}) {
  return store.put('audit', { id: id(), action, subject, details, createdAt: now() }, true);
}

export function makeAsset(draft, extra = {}) {
  const time = now();
  return { ...content(draft), id: id(), versionId: id(), version: 1, favorite: false,
    status: 'active', collectionIds: [], sourceIds: [], createdAt: time, updatedAt: time,
    usedAt: null, demo: false, ...extra };
}

function snapshot(asset, actor, note, proposalId = null) {
  return { id: asset.versionId, assetId: asset.id, n: asset.version, snapshot: asset,
    createdAt: asset.updatedAt, actor, note, proposalId };
}

export function writeVersion(store, asset, actor, note, proposalId = null) {
  return [store.put('assets', asset), store.put('versions', snapshot(asset, actor, note, proposalId), true)];
}

export function compareBase(current, expected) {
  if (!expected || expected !== current.versionId) {
    throw new Problem(409, '资产已更新。请打开当前版本，核对后再提交改动。');
  }
}

async function validateAssetRefs(store, data) {
  for (const collectionId of data.collectionIds ?? []) await requireRow(store, 'collections', collectionId);
  if (data.cover?.startsWith('/api/files/')) {
    const file = await requireRow(store, 'files', data.cover.split('/').at(-1));
    if (!/^image\/(?:png|jpeg|webp|gif)$/.test(file.type)) throw new Problem(400, '请选择图片附件作为封面。');
  }
}

export async function createAsset(store, input) {
  const asset = makeAsset(input, { collectionIds: strings(input.collectionIds, 36, 100) });
  return store.mutate(async () => {
    await validateAssetRefs(store, asset);
    return { value: asset, ops: [...writeVersion(store, asset, '用户', '创建资产'), audit(store, 'asset.create', asset.id)] };
  });
}

export async function createAssets(store, input) {
  object(input);
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 40) {
    throw new Problem(400, '每批请选择 1 到 40 条资产。');
  }
  if (input.articleLibrary !== undefined && typeof input.articleLibrary !== 'boolean') {
    throw new Problem(400, '文章库选项无效。');
  }
  const drafts = input.items.map(item => {
    object(item);
    return makeAsset(input.articleLibrary ? {...item,type:'article'} : item,
      {collectionIds:strings(item.collectionIds,36,100)});
  });
  return store.mutate(async () => {
    const assets = drafts.map(asset=>({...asset,collectionIds:[...asset.collectionIds]}));
    const ops = [];
    if (input.articleLibrary) {
      const collections = await store.all('collections');
      let folder = collections.find(item=>item.name==='文章库' && !item.parentId);
      if (!folder) {
        folder = {id:id(),name:'文章库',description:'从链接和原文收录的阅读资料',parentId:null,color:'violet',createdAt:now()};
        ops.push(store.put('collections',folder,true));
      }
      for (const asset of assets) {
        await validateAssetRefs(store,asset);
        if (!asset.collectionIds.includes(folder.id)) asset.collectionIds.push(folder.id);
      }
    } else {
      for (const asset of assets) await validateAssetRefs(store,asset);
    }
    for (const asset of assets) ops.push(...writeVersion(store,asset,'用户','批量创建资产'));
    ops.push(audit(store,'assets.create','workspace',{ids:assets.map(asset=>asset.id)}));
    return {value:{created:assets.length,assets},ops};
  });
}

export function isFavoritePatch(input) {
  return own(input, 'favorite') && Object.keys(input).length === 1;
}

export async function editAsset(store, key, input) {
  return store.mutate(async () => {
    const current = await requireRow(store, 'assets', key);
    const changes = fields.some(field => own(input, field)) || (input.requireBase===true && own(input,'collectionIds'));
    const asset = { ...current };
    const ops = [];
    if (own(input, 'collectionIds')) asset.collectionIds = strings(input.collectionIds, 36, 100);
    if (own(input, 'favorite')) {
      if (typeof input.favorite !== 'boolean') throw new Problem(400, '收藏状态无效。');
      asset.favorite = input.favorite;
    }
    if (own(input, 'status')) {
      if (!['active','archived','trash'].includes(input.status)) throw new Problem(400, '资产状态无效。');
      if (own(input,'expectedStatus') && input.expectedStatus !== current.status) {
        throw new Problem(409, '资产状态已变化，请刷新后再操作。');
      }
      asset.status = input.status;
    }
    if (changes) {
      compareBase(current, input.baseVersionId);
      if (current.status === 'trash') throw new Problem(409, '请先从回收站恢复资产。');
      Object.assign(asset, content(input, current), {
        versionId: id(), version: current.version + 1, updatedAt: now(), demo: false,
      });
      if (asset.type !== current.type) {
        delete asset.promptSource;
        delete asset.promptVariants;
      }
      if (asset.cover !== current.cover) delete asset.illustration;
      ops.push(...writeVersion(store, asset, '用户', str(input.note, 350, '修改说明') || '编辑资产'));
    } else ops.push(store.put('assets', asset));
    if (!isFavoritePatch(input)) await validateAssetRefs(store, asset);
    return { value: asset, ops: [...ops, audit(store, changes ? 'asset.edit' : 'asset.organize', key)] };
  });
}

export async function editPromptVariant(store,key,input) {
  const index = input.index;
  if (!Number.isInteger(index) || index<0) throw new Problem(400,'Prompt 来源标识无效。');
  return store.mutate(async()=>{
    const current = await requireRow(store,'assets',key);
    compareBase(current,input.baseVersionId);
    if (current.status==='trash') throw new Problem(409,'请先从回收站恢复资产。');
    const option = current.promptVariants?.[index];
    if (!option) throw new Problem(404,'找不到该 Prompt 来源。');
    const body = str(input.body,12000,'Prompt',{required:true});
    const details = str(input.details,18000,'详情');
    const summary = str(input.summary,1400,'简介');
    const variants = current.promptVariants.map((item,position)=>position===index ?
      {...item,body,details,summary,origin:body===option.body ? option.origin : '整理'} : item);
    const asset = {...current,promptVariants:variants,version:current.version+1,versionId:id(),updatedAt:now()};
    return {value:asset,ops:[...writeVersion(store,asset,'用户','编辑来源 Prompt'),audit(store,'asset.edit_prompt_source',key,{sourceId:option.sourceId})]};
  });
}

export async function assetAction(store, key, action, input) {
  return store.mutate(async () => {
    const asset = await requireRow(store, 'assets', key);
    const ops = [];
    let value = asset;
    if (action === 'use') {
      if (asset.status === 'trash') throw new Problem(409, '请先恢复资产。');
      value = { ...asset, usedAt: now() };
      ops.push(store.put('assets', value));
    } else if (action === 'duplicate') {
      value = makeAsset({ ...asset, title: asset.title.slice(0, 176) + ' 副本' }, {
        collectionIds: asset.collectionIds, sourceIds: asset.sourceIds,
      });
      ops.push(...writeVersion(store, value, '用户', '复制资产'));
    } else if (action === 'restore') {
      compareBase(asset, input.baseVersionId);
      if (asset.status === 'trash') throw new Problem(409, '请先从回收站恢复资产。');
      const version = await requireRow(store, 'versions', input.versionId);
      if (version.assetId !== asset.id) throw new Problem(404, '找不到该资产版本。');
      value = { ...asset, ...content(version.snapshot), version: asset.version + 1, versionId: id(), updatedAt: now(), demo: false };
      for (const field of ['details','promptSource','promptVariants']) {
        if (own(version.snapshot,field)) value[field] = version.snapshot[field];
        else delete value[field];
      }
      if (version.snapshot.illustration) value.illustration = version.snapshot.illustration;
      else delete value.illustration;
      ops.push(...writeVersion(store, value, '用户', '恢复版本 v' + version.n));
    } else if (action === 'delete') {
      if (asset.status !== 'trash') throw new Problem(409, '请先将资产移入回收站。');
      const [proposals, compositions] = await Promise.all([store.all('proposals'), store.all('compositions')]);
      for (const proposal of proposals) {
        if (proposal.targetId === key) {
          ops.push(store.put('proposals', { ...proposal, targetId:null, baseVersionId:null, targetDeleted:true,
            status:proposal.status === 'pending' ? 'rejected' : proposal.status, resolvedAt:proposal.resolvedAt ?? now() }));
        } else if (proposal.status === 'pending' && proposal.mergeIds?.includes(key)) {
          ops.push(store.put('proposals', { ...proposal, status:'rejected', targetDeleted:true, resolvedAt:now() }));
        }
      }
      for (const composition of compositions.filter(item => item.assetIds.includes(key))) {
        const assetIds = composition.assetIds.filter(assetId => assetId !== key);
        ops.push(assetIds.length ? store.put('compositions', { ...composition, assetIds }) : store.remove('compositions',composition.id));
      }
      ops.push(store.remove('assets', key));
      value = { deleted: key };
    } else throw new Problem(404, '找不到该操作。');
    return { value, ops: [...ops, audit(store, 'asset.' + action, key)] };
  });
}

export async function batchAssets(store, input) {
  object(input);
  let restore;
  if (own(input,'restore')) {
    if (!Array.isArray(input.restore) || !input.restore.length || input.restore.length > 50 ||
        own(input,'ids') || own(input,'status') || own(input,'favorite')) throw new Problem(400,'批量恢复格式无效。');
    restore = input.restore.map(item => {
      object(item);
      const key = str(item.id,100,'资产',{required:true});
      if (!['active','archived','trash'].includes(item.status)) throw new Problem(400,'资产状态无效。');
      return {id:key,status:item.status};
    });
    if (new Set(restore.map(item=>item.id)).size !== restore.length) throw new Problem(400,'资产不能重复。');
  }
  const keys = restore ? restore.map(item=>item.id) : strings(input.ids,50,100);
  if (!keys.length || (!restore && !own(input,'status') && !own(input,'favorite'))) throw new Problem(400,'请选择资产和批量操作。');
  if (own(input,'status') && !['active','archived','trash'].includes(input.status)) throw new Problem(400,'资产状态无效。');
  if (own(input,'favorite') && typeof input.favorite !== 'boolean') throw new Problem(400,'收藏状态无效。');
  if (own(input,'expectedStatus') && !['active','archived','trash'].includes(input.expectedStatus)) throw new Problem(400,'资产原状态无效。');
  if (own(input,'type') && !assetTypes.includes(input.type)) throw new Problem(400,'资产类型无效。');
  return store.mutate(async () => {
    const assets = await Promise.all(keys.map(key => requireRow(store,'assets',key)));
    if (assets.some(asset => (input.expectedStatus && asset.status!==input.expectedStatus) || (input.type && asset.type!==input.type))) {
      throw new Problem(409,'资产状态或类型已变化，请刷新后再操作。');
    }
    const updates = assets.map((asset,index) => ({ ...asset, status:restore?.[index].status ?? input.status ?? asset.status, favorite:input.favorite ?? asset.favorite }));
    const previous = assets.map(({id,status,favorite})=>({id,status,favorite}));
    return { value:{updated:updates.length,assets:updates,previous},
      ops:[...updates.map(asset=>store.put('assets',asset)),audit(store,'assets.batch','workspace',{ids:keys})] };
  });
}

async function removeCollections(store, keys, emptyOnly = false) {
  const collections = await store.all('collections');
  const byId = new Map(collections.map(item=>[item.id,item]));
  for (const key of keys) if (!byId.has(key)) throw new Problem(404,'找不到该合集。');
  const deleted = new Set(keys);
  if (emptyOnly) {
    const hasRetainedChild = collections.some(item => deleted.has(item.parentId) && !deleted.has(item.id));
    const assets = await store.all('assets');
    if (hasRetainedChild || assets.some(asset => asset.collectionIds?.some(id => deleted.has(id)))) {
      throw new Problem(409,'所选合集仍有资产或子合集，请刷新后再清理。');
    }
  }
  const parents = Object.create(null);
  for (const collection of collections) {
    if (deleted.has(collection.id) || !deleted.has(collection.parentId)) continue;
    let parentId = collection.parentId;
    const seen = new Set();
    while (parentId && deleted.has(parentId)) {
      if (seen.has(parentId)) throw new Problem(409,'合集层级无效。');
      seen.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    parents[collection.id] = parentId;
  }
  const deletedJson = JSON.stringify(keys);
  const parentJson = JSON.stringify(parents);
  return [
    [`UPDATE collections SET data=json_set(data,'$.parentId',(SELECT value FROM json_each(?) WHERE key=collections.id))
      WHERE owner=? AND id IN (SELECT key FROM json_each(?))`,[parentJson,store.owner,parentJson]],
    [`UPDATE assets SET data=json_set(data,'$.collectionIds',json(COALESCE(
      (SELECT json_group_array(value) FROM json_each(assets.data,'$.collectionIds')
       WHERE value NOT IN (SELECT value FROM json_each(?))),'[]')))
      WHERE owner=? AND EXISTS (SELECT 1 FROM json_each(assets.data,'$.collectionIds')
       WHERE value IN (SELECT value FROM json_each(?)))`,[deletedJson,store.owner,deletedJson]],
    ['DELETE FROM collections WHERE owner=? AND id IN (SELECT value FROM json_each(?))',[store.owner,deletedJson]],
  ];
}

export async function batchCollections(store, input) {
  object(input);
  if (own(input,'items') === own(input,'ids')) throw new Problem(400,'请选择一种合集批量操作。');
  if (own(input,'ids')) {
    const keys = strings(input.ids,50,100);
    if (!keys.length) throw new Problem(400,'请选择合集。');
    if (own(input,'emptyOnly') && typeof input.emptyOnly !== 'boolean') throw new Problem(400,'合集清理条件无效。');
    return store.mutate(async () => ({
      value:{deleted:keys.length},
      ops:[...await removeCollections(store,keys,input.emptyOnly),audit(store,'collections.delete','workspace',{ids:keys})],
    }));
  }
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 50) {
    throw new Problem(400,'每批请选择 1 到 50 个合集。');
  }
  const folders=input.items.map(item=>{
    object(item);
    return {id:id(),name:str(item.name,100,'合集名称',{required:true}),description:str(item.description,400,'说明'),
      parentId:str(item.parentId,100,'上级合集') || null,color:'violet',createdAt:now()};
  });
  return store.mutate(async ()=>{
    for (const folder of folders) if (folder.parentId) await requireRow(store,'collections',folder.parentId);
    return {value:{created:folders.length,collections:folders},
      ops:[...folders.map(folder=>store.put('collections',folder,true)),audit(store,'collections.create','workspace',{ids:folders.map(folder=>folder.id)})]};
  });
}

export async function changeCollection(store, key, method, input) {
  return store.mutate(async () => {
    const old = key ? await requireRow(store, 'collections', key) : null;
    if (method === 'DELETE') {
      return { value: { deleted: key }, ops: [
        ...await removeCollections(store,[key]),audit(store, 'collection.delete', key),
      ] };
    }
    const collection = {
      id: key ?? id(), name: str(input.name ?? old?.name, 100, '合集名称', { required: true }),
      description: str(input.description ?? old?.description, 400, '说明'),
      parentId: own(input, 'parentId') ? (str(input.parentId, 100, '上级合集') || null) : (old?.parentId ?? null),
      color: ['violet','clay','moss'].includes(input.color) ? input.color : (old?.color ?? 'violet'),
      createdAt: old?.createdAt ?? now(),
    };
    const seen = new Set([collection.id]);
    let parent = collection.parentId;
    while (parent) {
      if (seen.has(parent)) throw new Problem(400, '合集不能嵌套到自身。');
      seen.add(parent);
      parent = (await requireRow(store, 'collections', parent)).parentId;
    }
    return { value: collection, ops: [store.put('collections', collection), audit(store, 'collection.save', collection.id)] };
  });
}

export async function proposalDetail(store, key) {
  const proposal = await requireRow(store, 'proposals', key);
  const [latestSource, version, current, sourceSnapshots] = await Promise.all([
    proposal.sourceId ? store.get('sources', proposal.sourceId) : null,
    proposal.baseVersionId ? store.get('versions', proposal.baseVersionId) : null,
    proposal.targetId ? store.get('assets', proposal.targetId) : null,
    proposal.snapshotHash ? store.all('source_snapshots',{source_id:proposal.sourceId}) : [],
  ]);
  const matched = sourceSnapshots.find(item => item.contentHash === proposal.snapshotHash);
  const source = matched ? { ...matched, id:proposal.sourceId } : latestSource;
  const base = version?.snapshot ?? null;
  return { proposal, source, base, current,
    diff: diffLines(proposal.section ? '' : base?.body ?? '', proposal.draft.body ?? ''),
    ...(proposal.section ? { sourceDiff:diffLines(proposal.section.excerpt,proposal.draft.body ?? '') } : {}),
    conflict: Boolean(proposal.targetDeleted || (proposal.section && latestSource?.contentHash!==proposal.snapshotHash) ||
      (proposal.targetId && (!current || current.status === 'trash' || current.versionId !== proposal.baseVersionId))),
  };
}

function proposedContent(detail, input) {
  const { proposal, base } = detail;
  const proposed = content(input.draft === undefined ? proposal.draft : object(input.draft), proposal.draft);
  const decisions = input.decisions === undefined ? {} : object(input.decisions);
  const fieldChoices = input.fields === undefined ? {} : object(input.fields);
  const bodyBase = proposal.section ? '' : base?.body ?? '';
  const diff = diffLines(bodyBase, proposed.body);
  if (Object.keys(decisions).some(key => !diff.some(chunk => chunk.id === key))) {
    throw new Problem(409, '改动块已经变化，请重新选择。');
  }
  for (const [key, value] of Object.entries(fieldChoices)) {
    if (!fields.includes(key) || typeof value !== 'boolean') throw new Problem(400, '字段选择无效。');
    if (value === false && base && key !== 'body') proposed[key] = base[key];
  }
  if (Object.values(decisions).some(value => ![true,false,'accept','reject'].includes(value))) {
    throw new Problem(400, '改动选择无效。');
  }
  const body = fieldChoices.body === false && base ? bodyBase : applyDiff(bodyBase, proposed.body, decisions).body;
  if (proposal.section && !body.trim()) throw new Problem(400,'入库的 Prompt 不能为空。');
  return { draft: { ...proposed, body }, diff,
    ...(proposal.section ? {sourceDiff:diffLines(proposal.section.excerpt,body)} : {}) };
}

export async function proposalAction(store, key, action, input, prepareSection) {
  if (action === 'preview') return proposedContent(await proposalDetail(store, key), input);
  return store.mutate(async () => {
    const detail = await proposalDetail(store, key);
    const { proposal, current } = detail;
    if (proposal.status !== 'pending') throw new Problem(409, '此提案已经处理。');
    const status = action === 'approve' ? 'approved' : 'rejected';
    const decision = { ...proposal, status, resolvedAt: now() };
    const ops = [];
    let asset;
    if (status === 'approved') {
      if (detail.conflict) throw new Problem(409, '此提案依据的是旧版本。当前版本已保留，请重新发起分析。');
      const { draft } = proposedContent(detail, input);
      const sources = [...new Set([...(current?.sourceIds ?? []), ...(proposal.sourceId ? [proposal.sourceId] : [])])];
      if (proposal.section && prepareSection) {
        const approved = await prepareSection(store,proposal,draft);
        asset = approved.asset;
        ops.push(...approved.ops);
      } else if (proposal.kind === 'create') {
        asset = makeAsset(draft, { sourceIds: sources, demo: Boolean(proposal.demo) });
      } else {
        const mergedSources = new Set(sources);
        if (proposal.kind === 'merge') for (const mergeId of proposal.mergeIds ?? []) {
          if (mergeId === current.id) continue;
          const other = await requireRow(store, 'assets', mergeId);
          if (other.status !== 'active' || other.versionId !== proposal.mergeVersions?.[mergeId]) {
            throw new Problem(409, '待合并资产已变化，请重新生成提案。');
          }
          for (const source of other.sourceIds) mergedSources.add(source);
          ops.push(store.put('assets', { ...other, status: 'archived' }));
        }
        asset = { ...current, ...(proposal.kind === 'link' ? {} : draft),
          versionId: id(), version: current.version + 1, updatedAt: now(), sourceIds: [...mergedSources] };
      }
      await validateAssetRefs(store, asset);
      decision.finalVersionId = asset.versionId;
      decision.assetId = asset.id;
      decision.decisions = input.decisions ?? {};
      decision.fields = input.fields ?? {};
      if (!proposal.section || !prepareSection) ops.push(...writeVersion(store, asset, proposal.demo ? '示例提案审批' : 'AI 提案审批', proposal.reason, key));
    }
    ops.push(store.put('proposals', decision), audit(store, 'proposal.' + action, key, { assetId: asset?.id ?? null }));
    return { value: { proposal: decision, asset }, ops };
  });
}

export function sanitizeSettings(input, old = defaultSettings) {
  const settings = { ...old };
  for (const [key, valid] of Object.entries({
    theme: ['light','dark','system'], view: ['cards','card','grid','masonry','list','table'], density: ['comfortable','compact'],
    assistantSendMode: ['enter','ctrl-enter'],
  })) if (own(input,key)) {
    if (!valid.includes(input[key])) throw new Problem(400, '外观设置无效。');
    settings[key] = input[key];
  }
  if (own(input,'navigationOrder')) {
    const order = input.navigationOrder;
    if (!Array.isArray(order) || order.length > 30 ||
        order.some(route => typeof route !== 'string' || !/^[a-z][a-z0-9-]{0,29}$/.test(route) || route === 'settings')) {
      throw new Problem(400,'侧栏排序无效。');
    }
    settings.navigationOrder = [...new Set(order)];
  }
  for (const key of ['allowAI','shortcuts']) if (own(input,key)) {
    if (typeof input[key] !== 'boolean') throw new Problem(400, '开关设置无效。');
    settings[key] = input[key];
  }
  for (const key of ['chatModel','embeddingModel']) if (own(input,key)) settings[key] = str(input[key], 120, '模型名称');
  if (own(input,'concurrency')) {
    if (![1,2,3].includes(input.concurrency)) throw new Problem(400,'并发数必须为 1 至 3。');
    settings.concurrency = input.concurrency;
  }
  for (const [key,min,max] of [['monthlyTokens',0,100000000],['replyTokens',256,16000]]) {
    if (own(input,key)) {
      if (!Number.isSafeInteger(input[key]) || input[key]<min || input[key]>max) throw new Problem(400,'Token 限制无效。');
      settings[key]=input[key];
    }
  }
  if (own(input,'aliases')) {
    const aliases = Object.entries(object(input.aliases));
    if (aliases.length > 120) throw new Problem(400, '标签别名过多。');
    settings.aliases = Object.fromEntries(aliases.map(([key,value]) => [
      str(key,60,'别名',{required:true}), Array.isArray(value) ? strings(value,20,60) : str(value,60,'别名',{required:true}),
    ]));
  }
  if (own(input,'profileActivityClearedAt')) {
    if (!validTime(input.profileActivityClearedAt)) throw new Problem(400,'活动清理时间无效。');
    settings.profileActivityClearedAt=input.profileActivityClearedAt;
  }
  settings.id = 'workspace';
  return settings;
}

export async function saveSettings(store, input, transform = data => data) {
  return store.mutate(async () => {
    const changes=await transform(input);
    const settings=sanitizeSettings(changes, await store.get('settings', 'workspace') ?? defaultSettings);
    const clearing=changes.clearProfileActivity===true;
    if (clearing) settings.profileActivityClearedAt=now();
    const clearingUsage=changes.clearRecentUsage===true;
    if (clearingUsage) settings.recentUsageClearedAt=now();
    return { value: settings, ops: [store.put('settings', settings), audit(store, clearing ? 'profile.activity.clear' : clearingUsage ? 'usage.history.clear' : 'settings.save', settings.id)] };
  });
}

export function recent(items, key = 'createdAt') {
  return items.sort((a,b) => String(b[key] ?? '').localeCompare(String(a[key] ?? '')));
}

export function validTime(value) {
  return typeof value === 'string' && iso.test(value) && Number.isFinite(Date.parse(value));
}
export const MAX_ASSISTANT_REPLY = 200000;
