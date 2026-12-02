import { hash, id, now, Problem } from './store.mjs';
import { audit, content, makeAsset, object, requireRow, str, strings, writeVersion } from './domain.mjs';
import { extractPrompt, promptContent, promptOptionAsset, sourcePromptOptions } from '../web/prompt-content.js';
import { sourceIdentity, sourceUrl } from './source-url.mjs';

export async function saveSourceArticle(store, key, input = {}) {
  return store.mutate(() => prepareSourceArticle(store,key,input));
}

export function topicKey(value) {
  const title = value.normalize('NFKC').toLowerCase().trim().replace(/^[0-9]+[.、: ]+/, '');
  const topic = title.split(/\s+\/\s+/)[0].replace(/[\s\p{P}]/gu,'');
  return /^(?:鼠标悬停(?:效果)?|hover(?:effect)?|悬停(?:效果)?)$/.test(topic) ? '鼠标悬停' : topic;
}

export async function archiveSourceSections(store, sourceId, input) {
  return store.mutate(()=>prepareSourceSections(store,sourceId,input));
}

export async function prepareSourceSections(store, sourceId, input, {proposalId=null}={}) {
  const {sections,collectionName,sourceHash} = object(input);
  const name = str(collectionName,100,'合集名称');
  if (!Array.isArray(sections) || !sections.length || sections.length>12) {
    throw new Problem(400,'每批应包含 1 到 12 条文章词条。');
  }
  const prepared = sections.map(value=>{
    const {number,title,body,category,tags,summary,prompt,details,origin,targetId,sourceOffset} = object(value);
    if (!Number.isSafeInteger(number) || number<1 || number>9999) throw new Problem(400,'文章条目编号无效。');
    const excerpt = str(body,80000,'条目原文',{required:true}).replace(/\r\n?/g,'\n');
    const extracted = extractPrompt(excerpt);
    const text = prompt === undefined ? extracted.prompt : str(prompt,12000,'Prompt',{required:true});
    return {number, title:str(title,160,'条目标题',{required:true}), excerpt,
      category:str(category,60,'条目分类',{required:true}), tags:strings(tags), summary:str(summary,1400,'条目摘要'),
      body:text, details:details === undefined ? extracted.details : str(details,18000,'条目详情'),
      origin:text ? (text === extracted.prompt || excerpt.includes(text) ? '原文' : origin === 'AI 整理' ? origin : '整理') : '',
      targetId:str(targetId,100,'现有资料卡'),
      sourceOffset,
    };
  });
  if (new Set(prepared.map(section=>section.number)).size!==prepared.length) throw new Problem(400,'批次中存在重复的条目编号。');
  const source = await requireRow(store,'sources',sourceId);
  if (!source.text) throw new Problem(409,'请先保存文章正文。');
  if (sourceHash && source.contentHash !== sourceHash) throw new Problem(409,'文章正文已更新，请重新整理。');
  const original = source.text.replace(/\r\n?/g,'\n');
  const [assets,collections] = await Promise.all([store.all('assets'),name ? store.all('collections') : []]);
  const existing = new Map(assets.flatMap(asset=>sourcePromptOptions(asset)
    .filter(item=>item.sourceId===sourceId).map(option=>[option.entry,{asset,option}])));
  const sectionsToSave = prepared.filter(section=>{
    const match = existing.get(section.number);
    if (match?.asset.status==='trash') throw new Problem(409,'对应资料卡已在回收站，请先恢复。');
    return !match || (section.body && match.asset.status!=='trash' && !promptContent(promptOptionAsset(match.asset,match.option)).prompt);
  });
  const result = {created:0,existing:prepared.length-sectionsToSave.length};
  const saved = new Map(prepared.filter(item=>existing.has(item.number)).map(item=>[item.number,existing.get(item.number).asset]));
  if (!sectionsToSave.length) return {value:result,saved};
  const ops = [];
  let collection = name && collections.find(item=>item.name===name && !item.parentId);
  if (name && !collection) {
    collection = {id:id(),name,description:source.title.slice(0,300),parentId:null,color:'violet',createdAt:now()};
    ops.push(store.put('collections',collection,true));
  }
  for (const section of sectionsToSave) {
    const {number,title,excerpt,category,tags,summary,body,details,origin,targetId,sourceOffset} = section;
    const offset = sourceOffset === undefined ? original.indexOf(excerpt) : sourceOffset;
    if (!Number.isSafeInteger(offset) || offset<0 || original.slice(offset,offset+excerpt.length)!==excerpt) {
      throw new Problem(400,'条目正文与已保存的原文不一致。');
    }
    const figure = source.files?.find(file=>file.kind==='original'&&file.entry===number);
    const cover = figure ? '/api/files/'+figure.id : '';
    const attribution = {sourceId,entry:number,origin,title,sourceHash:source.contentHash,offset,length:excerpt.length};
    const illustration = figure ? {sourceId,caption:figure.caption,entry:number} : undefined;
    const match = existing.get(number);
    if (match) {
      const current = assets.find(asset=>asset.id===match.asset.id);
      const version = {version:current.version+1,versionId:id(),updatedAt:now()};
      const asset = match.option.key==='primary' ? {...current,...version,body,details,summary:summary || current.summary,promptSource:attribution} :
        {...current,...version,promptVariants:current.promptVariants.map((item,index)=>String(index)===match.option.key ? {...item,body,details,summary,origin} : item)};
      saved.set(number,asset);
      ops.push(...writeVersion(store,asset,'用户','补充文章 Prompt',proposalId));
      assets[assets.indexOf(current)] = asset;
      result.filled = (result.filled ?? 0) + 1;
      continue;
    }
    const candidates = assets.filter(asset=>asset.type==='prompt' && !asset.demo && asset.status!=='trash');
    const matched = candidates.filter(asset=>topicKey(asset.title)===topicKey(title));
    const current = targetId ? candidates.find(asset=>asset.id===targetId) : matched.length === 1 ? matched[0] : null;
    if (targetId && !current) throw new Problem(409,'找不到可用于合并的 Prompt 资料卡。');
    if (!targetId && matched.length > 1) throw new Problem(409,'有多张同主题资料卡，请选择要归入的卡片。');
    if (current) {
      const [primary] = sourcePromptOptions(current);
      const variants = [...(current.promptVariants ?? [])];
      if (variants.length >= 32) throw new Problem(409,'本资料卡已达 33 个来源版本上限。');
      variants.push({...attribution,body,details,summary,cover,caption:figure?.caption ?? ''});
      const asset = {...current,sourceIds:[...new Set([...current.sourceIds,sourceId])],
        ...(primary ? {} : {promptSource:{sourceId:null,entry:null,origin:'原有版本'}}),
        promptVariants:variants, version:current.version+1,versionId:id(),updatedAt:now(),
        collectionIds:collection ? [...new Set([...current.collectionIds,collection.id])] : current.collectionIds};
      saved.set(number,asset);
      ops.push(...writeVersion(store,asset,'用户','添加文章 Prompt 来源',proposalId));
      assets[assets.indexOf(current)] = asset;
      result.linked = (result.linked ?? 0) + 1;
    } else {
      const asset = makeAsset({type:'prompt',title,body,details,category,tags,summary,cover},{
        sourceIds:[sourceId],sourceEntry:number,sourceRef:{entries:[{number,title}]},promptSource:attribution,
        collectionIds:collection ? [collection.id] : [],...(illustration ? {illustration} : {}),
      });
      saved.set(number,asset);
      ops.push(...writeVersion(store,asset,'用户','收录文章 Prompt',proposalId));
      assets.push(asset);
      result.created++;
    }
  }
  ops.push(audit(store,'source.archive_sections',sourceId,{entries:sectionsToSave.map(section=>section.number)}));
  return {value:result,ops,saved};
}

export async function stageArticlePromptProposals(store,sourceId,input) {
  const {sections,sourceHash,replaceId,requestId} = object(input);
  if (!Array.isArray(sections) || !sections.length || sections.length>24) throw new Problem(400,'每次可送审 1 至 24 条资料卡。');
  return store.mutate(async()=>{
    const numbered = new Set();
    const [source,proposals,assets] = await Promise.all([
      requireRow(store,'sources',sourceId),store.all('proposals',{source_id:sourceId}),store.all('assets',{status:'active'}),
    ]);
    if (!source.text?.trim() || !source.contentHash || source.contentHash!==sourceHash) throw new Problem(409,'文章正文已更新，请重新整理。');
    const original = source.text.replace(/\r\n?/g,'\n');
    const replacement = replaceId && proposals.find(item=>item.id===replaceId && item.section);
    if (replaceId && !replacement) throw new Problem(409,'只能重做待处理的文章草稿。');
    let redo;
    if (replacement) {
      if (replacement.status!=='pending') {
        if (replacement.redoRequestId===requestId && replacement.supersededBy?.length) {
          return {value:{created:0,ids:replacement.supersededBy}};
        }
        throw new Problem(409,'原草稿已经处理。');
      }
      redo = await requireRow(store,'usage',str(requestId,100,'重做记录',{required:true}));
      if (redo.kind!=='article-redo' || redo.imported || redo.proposalId!==replaceId || redo.sourceId!==sourceId || redo.sourceHash!==sourceHash) {
        throw new Problem(409,'重做记录与原草稿不匹配。');
      }
    }
    const ops = [];
    const pending = [];
    for (const raw of sections) {
      const value = object(raw);
      const number = value.number;
      if (!Number.isSafeInteger(number) || number<1 || number>9999 || numbered.has(number)) throw new Problem(400,'文章条目编号无效或重复。');
      numbered.add(number);
      const title = str(value.title,160,'标题',{required:true});
      const category = str(value.category,60,'分类',{required:true});
      const excerpt = str(value.body,80000,'来源原文',{required:true}).replace(/\r\n?/g,'\n');
      const offset = original.indexOf(excerpt,redo?.selection.start ?? 0);
      if (offset<0 || (redo && offset+excerpt.length>redo.selection.end)) throw new Problem(400,'草稿与对应的原文选区不一致。');
      const body = str(value.prompt,12000,'Prompt',{required:true});
      const origin = excerpt.includes(body) ? '原文' : value.origin==='AI 整理' ? 'AI 整理' : '整理';
      const draft = content({type:'prompt',title,category,body,details:str(value.details,18000,'详情'),
        summary:str(value.summary,1400,'简介'),tags:strings(value.tags)});
      const targetId = str(value.targetId,100,'已有资料卡');
      const eligible = assets.filter(asset=>asset.type==='prompt' && !asset.demo);
      const matches = eligible.filter(asset=>topicKey(asset.title)===topicKey(title));
      if (!targetId && matches.length>1) throw new Problem(409,'有多张同名资料卡，请先选择一张。');
      const target = targetId ? eligible.find(asset=>asset.id===targetId) : matches[0];
      if (targetId && !target) throw new Problem(409,'所选资料卡已不可用。');
      const fingerprint = await hash(JSON.stringify([sourceId,sourceHash,number,target?.id,draft,replaceId || null]));
      const same = proposals.find(item=>item.fingerprint===fingerprint && item.status!=='rejected');
      if (same) { pending.push(same.id); continue; }
      const proposal = {id:id(),sourceId,snapshotHash:sourceHash,kind:target?'update':'create',
        targetId:target?.id ?? null,baseVersionId:target?.versionId ?? null,status:'pending',
        section:{number,excerpt,origin,offset,...(replacement?{replaces:replacement.id,redoRequestId:requestId}: {})},
        createdAt:now(),draft,fingerprint,evidence:[{quote:excerpt.slice(0,2000),kind:origin==='原文'?'原文':'整理'}],
        reason:target?'为已有资料卡添加此文章的来源版本。':'收录此文章的可复用 Prompt。',
      };
      ops.push(store.put('proposals',proposal,true));
      pending.push(proposal.id);
    }
    if (replacement && ops.length) ops.push(store.put('proposals',{...replacement,status:'rejected',resolvedAt:now(),supersededBy:pending,redoRequestId:requestId}));
    const created = pending.filter(key=>!proposals.some(item=>item.id===key)).length;
    if (created) ops.push(audit(store,'source.prompt_proposals',sourceId,{ids:pending,replaces:replaceId || null}));
    return {value:{created,ids:pending},ops};
  });
}

export async function prepareApprovedSection(store,proposal,draft) {
  const section = proposal.section;
  const prepared = await prepareSourceSections(store,proposal.sourceId,{sourceHash:proposal.snapshotHash,sections:[{
    number:section.number,title:draft.title,category:draft.category,body:section.excerpt,
    prompt:draft.body,details:draft.details,summary:draft.summary,tags:draft.tags,origin:section.origin,targetId:proposal.targetId,sourceOffset:section.offset,
  }]},{proposalId:proposal.id});
  const asset = prepared.saved?.get(section.number);
  if (!asset) throw new Problem(409,'文章条目已变化，请重新整理。');
  return {asset,ops:prepared.ops ?? []};
}

export async function prepareSourceArticle(store, key, input = {}) {
  object(input);
  const sourceId = str(key, 100, '来源', { required: true });
  const source = await requireRow(store, 'sources', sourceId);
  if (typeof source.text !== 'string' || !source.text.trim()) {
    throw new Problem(409, '来源尚无正文，请先获取或补充正文。');
  }
  const assets = await store.all('assets');
  const existing = assets.find(asset => asset.sourceArticleId === sourceId) ?? assets.find(asset =>
    asset.type === 'article' && asset.sourceIds?.includes(sourceId) && asset.body === source.text);
  const ops = [];
  if (input.originalUrl !== undefined) {
    const link = sourceUrl(input.originalUrl);
    if (!source.canonicalUrl || sourceIdentity(source.canonicalUrl) !== sourceIdentity(link.canonical)) {
      throw new Problem(400, '阅读原文的链接需要指向同一篇文章。');
    }
    if (source.url !== link.original) {
      ops.push(store.put('sources',{...source,url:link.original}));
      ops.push(audit(store,'source.update_original_url',sourceId));
    }
  }
  let folder;
  if (input.library === true) {
    const collections = await store.all('collections');
    folder = collections.find(collection=>collection.name==='文章库' && !collection.parentId);
    if (!folder) {
      folder = {id:id(),name:'文章库',description:'从链接和原文收录的阅读资料',parentId:null,color:'violet',createdAt:now()};
      ops.push(store.put('collections',folder,true));
    }
  }
  if (existing) {
    if (existing.status === 'trash') throw new Problem(409, '这篇资料已在回收站，请先恢复原资产。');
    if (!folder || existing.collectionIds.includes(folder.id)) return {value:{asset:existing,created:false},ops};
    const asset = {...existing,collectionIds:[...existing.collectionIds,folder.id]};
    return {value:{asset,created:false},ops:[...ops,store.put('assets',asset)]};
  }
  if (source.text.length > (source.contentBlocks?.length ? 160000 : 80000)) throw new Problem(400, '原文超过单条资产正文长度上限，请先拆分资料。');
  const asset = makeAsset({
    title: input.title === undefined ? source.title : input.title,
    type: 'article',
    category: input.category === undefined ? '参考资料' : input.category,
    summary: input.summary === undefined ? (folder ? source.text.trim().replace(/\s+/g,' ').slice(0,180) : '') : input.summary,
    tags: input.tags === undefined ? [] : strings(input.tags),
    body: source.text,
  }, { sourceIds: [sourceId], sourceArticleId: sourceId,collectionIds:folder ? [folder.id] : [] });
  return {
    value: { asset, created: true },
    ops: [...ops,
      ...writeVersion(store, asset, '用户', '将原始资料保存为文章资产'),
      audit(store, 'source.save_article', asset.id, { sourceId }),
    ],
  };
}
