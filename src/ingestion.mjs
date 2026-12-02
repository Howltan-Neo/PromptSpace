import { id, now, Problem, hash } from './store.mjs';
import { audit, content, object, requireRow, str, strings } from './domain.mjs';
import { captureGitHub, runPipeline } from './pipeline.mjs';
import { createProvider } from './provider.mjs';
import { chunkText, searchAssets } from './search.mjs';
import { prepareSourceArticle,stageArticlePromptProposals } from './source-library.mjs';
import { sourceUrl } from './source-url.mjs';
import { followRecurringAuthor } from './saved-links.mjs';
import { captureWithRules, matchingCaptureRule, retainNativeCaptureCandidate } from './capture-rules.mjs';
import { prepareCapturedArchive } from './capture-archive.mjs';
import { meterModel } from './model-budget.mjs';
import { articlePromptDrafts } from './article-prompts.mjs';

const leaseMs = 8 * 60 * 1000;
const active = new Map();
const attachmentTypes = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif','gif'],
  ['text/plain','txt'], ['text/markdown','md'], ['application/pdf','pdf'], ['application/json','json'],
]);

export function config(env, settings = {}) {
  const model = (!env.manualModel && settings.chatModel) || env.AI_MODEL;
  const embeddingModel = (!env.manualModel && settings.embeddingModel) || env.EMBEDDING_MODEL;
  const chat = Boolean(env.AI_API_KEY && model);
  const embedding = Boolean((env.EMBEDDING_API_KEY || env.AI_API_KEY) && embeddingModel);
  const secrets = {
    baseUrl: env.AI_BASE_URL || 'https://api.openai.com/v1',
    apiKey: chat ? env.AI_API_KEY : undefined, model,
    embeddingBaseUrl: env.EMBEDDING_BASE_URL || env.AI_BASE_URL || 'https://api.openai.com/v1',
    embeddingApiKey: embedding ? env.EMBEDDING_API_KEY || env.AI_API_KEY : undefined,
    embeddingModel,
    fetchImpl:env.modelFetch,
    timeoutMs: Math.min(65000, Math.max(2000, Number(env.AI_TIMEOUT_MS) || 35000)),
  };
  return { chat, embedding, embeddingModel, indexKey:env.embeddingIndexKey || embeddingModel,
    provider: meterModel(env.budgetStore,settings,createProvider(secrets)) };
}

export function decodeFile(value) {
  const name = str(value?.name, 175, '附件名称', { required: true }).replace(/[\\\/\r\n]/g, '_');
  let type = str(value?.type, 80, '附件类型');
  if (!type) type = [...attachmentTypes].find(([, ext]) => name.toLowerCase().endsWith('.' + ext))?.[0] ?? '';
  if (!attachmentTypes.has(type)) throw new Problem(400, '附件仅支持常见图片、PDF、纯文本、Markdown 和 JSON。');
  const data = value.data;
  if (typeof data !== 'string' || !/^[a-zA-Z0-9+/]*={0,2}$/.test(data) || data.length < 4 || data.length % 4 !== 0 || data.length > 1365340) {
    throw new Problem(400, '附件内容无效或超过 1 MiB。');
  }
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  if (bytes.length > 1024 * 1024 || btoa(atob(data)) !== data) throw new Problem(400, '附件超过 1 MiB 或编码无效。');
  const binary = Array.from(bytes.slice(0, 12));
  const mark = String.fromCharCode(...binary);
  const magic = {
    'image/png': binary.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10',
    'image/jpeg': binary.slice(0, 3).join(',') === '255,216,255',
    'image/gif': /^GIF8[79]a/.test(mark),
    'image/webp': mark.slice(0, 4) === 'RIFF' && mark.slice(8,12) === 'WEBP',
    'application/pdf': mark.startsWith('%PDF-'),
  };
  if (Object.hasOwn(magic, type) && !magic[type]) throw new Problem(400, '附件内容与声明的文件类型不符。');
  let text;
  if (/^text\//.test(type) || type === 'application/json') {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Problem(400, '请以 UTF-8 保存文本附件。'); }
  }
  return { name, type, data, text };
}

function snapshot(store, source) {
  return store.put('source_snapshots', { ...source, id: id(), sourceId: source.id,
    contentHash: source.contentHash, files: source.files.map(({ id, name, type }) => ({ id, name, type })) }, true);
}

export async function intake(store, input) {
  const urls = input.urls ?? [];
  const files = input.files ?? [];
  if (!Array.isArray(urls) || urls.length > 12 || !Array.isArray(files) || files.length > 4) {
    throw new Problem(400, '每次最多采集 12 条链接或 4 个附件。');
  }
  const unique = [...new Map(urls.map(sourceUrl).map(entry => [entry.canonical, entry])).values()];
  const preparedFiles = files.map(decodeFile);
  const plain = str(input.text, 160000, '原始文字', { preserve: true });
  const text = [plain, ...preparedFiles.map(file => file.text)].filter(value => value?.trim()).join('\n\n').slice(0, 160000);
  const title = str(input.title, 180, '资料标题');
  const articleOnly = input.articleOnly === true;
  const author = str(input.author, 160, '来源作者');
  const publishedAt = str(input.publishedAt, 100, '来源日期');
  if (!unique.length && !text && !files.length) throw new Problem(400, '请填写链接、资料正文或添加附件。');
  const signature = text ? await hash(text) : '';
  const intakeEntries = [...unique];
  if ((!unique.length && (text || files.length)) || (unique.length > 1 && (text || files.length))) intakeEntries.push(null);
  return store.mutate(async () => {
    const records = [];
    const ops = [];
    for (const entry of intakeEntries) {
      const withNotes = !entry || unique.length === 1;
      const old = entry ? (await store.all('sources', { canonical_url: entry.canonical }))[0] : null;
      let existing;
      if (old) {
        const jobs = await store.all('jobs', { source_id: old.id });
        existing = jobs.sort((a,b) => b.createdAt.localeCompare(a.createdAt)).find(job=>Boolean(job.articleOnly)===articleOnly);
      }
      const supplement = articleOnly && old && withNotes && text && !old.text.trim() &&
        !['queued','running','done'].includes(existing?.state);
      if (existing && !supplement) {
        if (existing.removed) {
          existing = {...existing,removed:false,updatedAt:now()};
          ops.push(store.put('jobs',existing),audit(store,'job.restore',existing.id));
        }
        records.push(existing);
        continue;
      }
      const source = supplement ? {...old,title:title||old.title,text,contentHash:signature,completeness:'用户补充的正文'} :
        old ?? { id: id(), url: entry?.original ?? '', canonicalUrl: entry?.canonical ?? null,
        platform: entry?.platform ?? (preparedFiles.length ? '本地附件' : '手动笔记'), title: title || entry?.platform || preparedFiles[0]?.name || '手动资料',
        text: withNotes ? text : '', createdAt: now(), contentHash: withNotes ? signature : '', files: [],
        author: withNotes ? author : '', publishedAt: withNotes ? publishedAt : '',
        completeness: withNotes && text ? '用户提供的正文' : '待获取正文' };
      if (withNotes && preparedFiles.length && !old) {
        source.files = preparedFiles.map(({ name, type }) => ({ id: id(), name, type }));
      }
      ops.push(store.put('sources', source));
      if ((!old || supplement) && source.contentHash) ops.push(snapshot(store, source));
      if (!old) source.files.forEach((file, index) => {
        ops.push(store.put('files', { ...file, data: preparedFiles[index].data, sourceId: source.id }, true));
      });
      const job = { id: existing?.id ?? id(), sourceId: source.id, state: 'queued', stage: 'capture',articleOnly,
        ...(input.captureMode ? {captureMode:input.captureMode} : {}),
        ...(input.autoOrganize===true && articleOnly ? {autoOrganize:true} : {}),
        createdAt: existing?.createdAt ?? now(), updatedAt: now(), error: '', steps: [], attempts: existing?.attempts ?? 0, attemptId: null };
      ops.push(store.put('jobs', job, !existing), audit(store, 'capture.submit', source.id, { jobId: job.id }));
      records.push(job);
    }
    return { value: { jobs: records }, ops };
  });
}

export async function jobAction(store, key, action, input) {
  const job = await store.mutate(async () => {
    const current = await requireRow(store, 'jobs', key);
    if (current.removed) throw new Problem(409, '请先恢复该收集记录。');
    const source = await requireRow(store, 'sources', current.sourceId);
    if (action === 'pause' && !['queued','running'].includes(current.state)) {
      throw new Problem(409,'当前任务无法暂停。');
    }
    if (action === 'cancel' && !['queued','running','waiting'].includes(current.state)) {
      throw new Problem(409, '此任务无法取消。');
    }
    if (action === 'retry' && ['queued','running'].includes(current.state)) {
      throw new Problem(409, '任务已在处理队列中。');
    }
    let resumeSourceHash = '';
    if (action === 'retry' && !input.text?.trim?.() && source.text?.trim() && source.contentHash &&
        await hash(source.text) === source.contentHash &&
        current.steps?.some(step=>step.step==='capture' && step.status==='completed')) {
      const snapshots = await store.all('source_snapshots',{source_id:source.id});
      if (snapshots.some(item=>item.contentHash===source.contentHash)) resumeSourceHash = source.contentHash;
    }
    const job = action === 'retry' ? { ...current, state:'queued',
      error:'', updatedAt:now(), stage:resumeSourceHash ? 'archive' : 'capture', attemptId:null, resumeSourceHash,
      ...(resumeSourceHash ? {} : {checkpoints:null}),
      steps:resumeSourceHash ? [{step:'capture',status:'completed',at:now(),reused:true}] : [] } :
      { ...current, state:action === 'pause' ? 'paused' : 'cancelled', error:'',updatedAt:now(),attemptId:null,
        steps:(current.steps ?? []).map(step=>step.status==='running' ? {...step,status:action==='pause'?'paused':'cancelled'} : step) };
    const ops = [];
    if (action === 'retry' && input.text?.trim?.()) {
      const text = str(input.text, 160000, '补充正文', { required:true, preserve:true });
      const contentHash = await hash(text);
      const updated = { ...source, text, contentHash, capturedAt: now(), completeness: '用户补充的正文' };
      ops.push(store.put('sources', updated));
      if (!(await store.all('source_snapshots', { source_id: source.id })).some(item => item.contentHash === contentHash)) ops.push(snapshot(store, updated));
    }
    return { value: job, ops: [...ops, store.put('jobs', job), audit(store, 'job.' + action, key)] };
  });
  if (action !== 'retry') active.get(store.owner + ':' + key)?.abort();
  return job;
}

export async function batchJobs(store, input) {
  object(input);
  const keys = strings(input.ids,50,100);
  if (!keys.length || typeof input.removed !== 'boolean') throw new Problem(400,'请选择收集记录和操作。');
  const jobs = await store.mutate(async () => {
    const current = await Promise.all(keys.map(key=>requireRow(store,'jobs',key)));
    const updated = current.map(job=>{
      const cancel = input.removed && ['queued','running'].includes(job.state);
      return {...job,removed:input.removed,updatedAt:now(),
        ...(cancel ? {state:'cancelled',attemptId:null,error:''} : {})};
    });
    return {value:updated,ops:[
      ...updated.map(job=>store.put('jobs',job)),
      audit(store,'jobs.visibility','workspace',{ids:keys,removed:input.removed}),
    ]};
  });
  if (input.removed) for (const job of jobs) active.get(store.owner+':'+job.id)?.abort();
  return {updated:jobs.length,jobs};
}

export async function verifyCapturedArticle(store,sourceId,input) {
  if (input?.confirmed!==true) throw new Problem(400,'请先核对文章的正文和图片顺序。');
  return store.mutate(async()=>{
    const source = await requireRow(store,'sources',sourceId);
    if (!source.contentBlocks?.length) throw new Problem(409,'没有可核对的采集结构。');
    if (source.verifiedAt) return {value:{verifiedAt:source.verifiedAt,missing:source.missingMedia ?? 0}};
    const missing = source.contentBlocks.filter(block=>block.kind==='image-missing').length;
    const verifiedAt = now();
    const updated = {...source,verifiedAt,missingMedia:missing,
      completeness:missing?'图文位置已核对，部分图片缺失':'图文位置已核对'};
    const jobs = (await store.all('jobs',{source_id:sourceId})).filter(job=>job.articleOnly && job.stage==='archive' && job.state==='waiting');
    const ops = jobs.map(job=>store.put('jobs',{...job,state:job.autoOrganize?'queued':'done',
      stage:job.autoOrganize?'analysis':missing?'partial':'done',error:missing ? '部分图片缺失，已保留原位和阅读原文入口。' : '',updatedAt:verifiedAt}));
    return {value:{verifiedAt,missing},ops:[store.put('sources',updated),...ops,audit(store,'source.verify_media',sourceId,{missing})]};
  });
}

async function recordUsage(store, entry) {
  const value = { ...entry, id: id(), createdAt: now() };
  await store.mutate(async () => ({ ops: [store.put('usage', value, true)] }));
}

async function attemptUpdate(store, key, attemptId, update) {
  return store.mutate(async () => {
    const job = await requireRow(store, 'jobs', key);
    if (job.state !== 'running' || job.attemptId !== attemptId) return { value: false };
    const { patch, extra = [] } = await update(job);
    return { value: true, ops: [store.put('jobs', { ...job, ...patch, updatedAt: now() }), ...extra] };
  });
}

async function claim(store, concurrency, articleOnly) {
  return store.mutate(async () => {
    const [running, queue] = await Promise.all([store.all('jobs', { state: 'running' }), store.all('jobs', { state: 'queued' })]);
    const expired = running.filter(job => Date.now() - Date.parse(job.updatedAt) > leaseMs);
    const ops = expired.map(job => store.put('jobs', { ...job, state: 'failed', attemptId: null,
      updatedAt: now(), error: '上次处理意外停止。可重试，已保存的原文仍在。' }));
    if (running.length - expired.length >= concurrency) return { ops };
    const job = queue.sort((a,b) => a.createdAt.localeCompare(b.createdAt)).find(item=>!item.removed && (!articleOnly || item.articleOnly));
    if (!job) return {ops};
    const started = { ...job, state: 'running', stage: job.resumeSourceHash ? 'archive' : 'capture',
      steps: job.resumeSourceHash ? job.steps : [], attemptId: id(),
      updatedAt: now(), attempts: job.attempts + 1, error: '' };
    return { value: started, ops: [...ops, store.put('jobs', started)] };
  });
}

function safeError(error) {
  return typeof error?.message === 'string' ? error.message.slice(0, 380) : '处理未完成，请重试。';
}

export async function runNext(store, env, capture, {articleOnly=false,inspect}={}) {
  const settings = await store.get('settings', 'workspace');
  const job = await claim(store, settings?.concurrency ?? 1,articleOnly);
  if (!job) return;
  const { id: key, attemptId } = job;
  const controller = new AbortController();
  const signal = controller.signal;
  const activeKey = store.owner + ':' + key;
  active.set(activeKey, controller);
  const onStep = async (step, status, reused=false) => {
    const found = await attemptUpdate(store, key, attemptId, current => ({
      patch: { stage: step, steps: [...current.steps, { step, status, at: now(), ...(reused?{reused:true}:{}) }] },
    }));
    if (!found) controller.abort();
    signal.throwIfAborted();
  };
  try {
    let source = await requireRow(store, 'sources', job.sourceId);
    const snapshots = job.resumeSourceHash ? await store.all('source_snapshots',{source_id:source.id}) : [];
    const resume = Boolean(job.resumeSourceHash && source.contentHash===job.resumeSourceHash &&
      source.text?.trim() && await hash(source.text)===job.resumeSourceHash &&
      snapshots.some(item=>item.contentHash===job.resumeSourceHash));
    if (!resume) {
      await attemptUpdate(store,key,attemptId,()=>({patch:{resumeSourceHash:'',steps:[]}}));
      await onStep('capture', 'running');
    }
    if (!source.text.trim() && source.url) {
      let captured;
      const captureStarted = Date.now();
      try {
        const mode = job.captureMode || env.captureDefaultMode;
        const target = source.url || source.canonicalUrl;
        if (source.platform === 'GitHub' && mode!=='cloud' &&
            (env.captureRulesEnabled===false || !await matchingCaptureRule(store,target))) {
          try { captured = await captureGitHub(source.canonicalUrl, { signal }); }
          catch (error) { if (!capture) throw error; }
        }
        if (!captured && capture) captured = env.captureRulesEnabled===false
          ? await capture(target,{signal,mode})
          : await captureWithRules(store,capture,target,{signal,mode});
        if (!captured) throw new Problem(422, '站点版支持 GitHub 公开仓库 README。其他网页请粘贴正文。');
        if (!captured.text.trim() || captured.text.length>160000) throw new Problem(422,'文章正文为空或超过自动收录长度，请手动分段。');
      } catch (error) {
        if (signal.aborted) throw error;
        await onStep('capture', 'failed');
        await attemptUpdate(store, key, attemptId, () => ({ patch: { state: 'waiting', error: safeError(error) + ' 可补充正文后重试。' } }));
        return;
      }
      const archived = {...captured,url:source.url,canonicalUrl:source.canonicalUrl,contentHash:await hash(captured.text)};
      await attemptUpdate(store, key, attemptId, async () => {
        const snapshots = await store.all('source_snapshots', { source_id: source.id });
        const prepared = captured.contentBlocks ? await prepareCapturedArchive(store,source,archived) :
          {source:{...source,...archived},ops:[store.put('sources',{...source,...archived})]};
        source = prepared.source;
        return {patch:{captureEngine:captured.captureEngine || (source.platform==='GitHub' ? 'GitHub' : '内置解析'),
          captureDurationMs:Date.now()-captureStarted},extra:[...prepared.ops,...snapshots.some(item=>item.contentHash===source.contentHash)?[]:[snapshot(store,source)]]};
      });
      if (job.autoOrganize && captured.nativeSelector && modeIsFallback(job,env)) {
        await retainNativeCaptureCandidate(store,captured.finalUrl || source.url,captured.nativeSelector).catch(()=>{});
      }
    }
    if (!resume) await onStep('capture', 'completed');
    if (!source.text.trim()) {
      await attemptUpdate(store, key, attemptId, () => ({ patch: { state: 'waiting', error: '附件已保存。请补充可用于分析的正文。' } }));
      return;
    }
    if (job.articleOnly) {
      const hasImages = source.contentBlocks?.some(block=>['image','image-missing'].includes(block.kind));
      const needsReview = /待逐项核对/.test(source.completeness||'') && !source.verifiedAt && (!job.autoOrganize || hasImages);
      const organize=job.autoOrganize===true && !needsReview;
      await attemptUpdate(store,key,attemptId,async()=>{
        const entry = await prepareSourceArticle(store,source.id,{library:true});
        return {patch:{state:needsReview?'waiting':organize?'running':'done',stage:needsReview?'archive':organize?'analysis':'done',
          error:needsReview?'原文已保存，可在文章库核对图文位置及缺失项。':'',assetId:entry.value.asset.id},extra:entry.ops ?? []};
      });
      const promptArticle = /提示词|\bprompt\b/i.test(source.title+'\n'+source.text);
      if (organize && promptArticle) {
        await onStep('analysis','running');
        const preferences=await store.get('settings','workspace');
        const ready=preferences?.allowAI && config(env,preferences).chat;
        const drafts=await articlePromptDrafts(store,source.id,env,{ai:ready && source.text.length<=10000,images:true},signal);
        for(let offset=0;offset<drafts.drafts.length;offset+=24){
          signal.throwIfAborted();
          await stageArticlePromptProposals(store,source.id,{sourceHash:drafts.sourceHash,sections:drafts.drafts.slice(offset,offset+24)});
        }
        const proposed=(await store.all('proposals',{source_id:source.id})).filter(item=>item.status==='pending').length;
        await onStep('analysis','completed');
        await attemptUpdate(store,key,attemptId,()=>({patch:{state:'done',stage:source.missingMedia||drafts.pending?'partial':'done',proposalCount:proposed,
          error:drafts.pending?'部分条目仍可在文章中整理。':''}}));
      }
      if (!signal.aborted) await followRecurringAuthor(store,source,inspect,signal).catch(()=>{});
      if (!organize || promptArticle) return;
    }
    const setting = await store.get('settings', 'workspace');
    const models = config(env, setting);
    if (!setting.allowAI || !models.chat) {
      await attemptUpdate(store, key, attemptId, () => ({ patch: {
        state:'waiting', stage:setting.allowAI ? 'model-settings' : 'authorization',
        error: setting.allowAI ? '原文已保存。配置文本模型后可继续知识提炼。' : '原文已保存。在设置中允许发送内容给模型后可重试。',
      } }));
      return;
    }
    const assets = await store.all('assets', { status: 'active' });
    const byId = new Map(assets.map(asset => [asset.id, asset]));
    const identity = await hash(JSON.stringify([source.contentHash,(!env.manualModel && setting.chatModel) || env.AI_MODEL,
      env.AI_BASE_URL || '',models.indexKey || '',assets.map(asset=>[asset.id,asset.versionId]).sort()]));
    const checkpoint = resume && job.checkpoints?.identity===identity ? job.checkpoints.values ?? {} : {};
    const onCheckpoint = async (step,value) => {
      if (new TextEncoder().encode(JSON.stringify(value)).length>300000) return;
      const found = await attemptUpdate(store,key,attemptId,current=>({
        patch:{checkpoints:{identity,values:{...(current.checkpoints?.identity===identity ? current.checkpoints.values : {}),[step]:value}}},
      }));
      if (!found) controller.abort();
      signal.throwIfAborted();
    };
    const task = await runPipeline({
      source, assets,provider: models.provider, signal, onStep, checkpoint, onCheckpoint,
      onUsage: entry => recordUsage(store, { ...entry, kind: 'ingestion', jobId: key,supplier:env.AI_PROVIDER }),
      findRelated: async analysis => {
        const terms = [source.title, ...(analysis.searchQueries ?? []), ...String(analysis.summary ?? '').split(/\s+/).slice(0,5)].join(' ').slice(0, 420);
        const { results } = await searchWorkspace(store, env, terms, { assets, limit: 8, signal });
        const exact = assets.filter(asset => asset.body.trim() === source.text.trim());
        return [...new Map([...exact, ...results.map(hit => byId.get(hit.id))].filter(Boolean).map(asset => [asset.id, asset])).values()].slice(0, 8);
      },
    });
    await attemptUpdate(store, key, attemptId, async () => {
      const ops = [];
      const others = await store.all('proposals', { source_id: source.id });
      const fingerprints = new Set(others.map(item => item.fingerprint));
      for (const entry of task.proposals) {
        const prior = byId.get(entry.targetId);
        const draft = content(entry.draft ?? {}, prior);
        const fingerprint = await hash(JSON.stringify([source.contentHash, entry.kind, entry.targetId, prior?.versionId, draft]));
        if (fingerprints.has(fingerprint)) continue;
        fingerprints.add(fingerprint);
        const mergeVersions = Object.fromEntries((entry.mergeIds ?? []).map(otherId => [otherId, byId.get(otherId)?.versionId]));
        const proposal = { ...entry, draft, id: id(), sourceId: source.id, snapshotHash: source.contentHash,
          status: 'pending', baseVersionId: prior?.versionId ?? null, createdAt: now(), demo: false, fingerprint, mergeVersions };
        ops.push(store.put('proposals', proposal, true));
      }
      return { patch: { state: 'done', stage: 'done', error: '', analysis: task.analysis, review: task.review,checkpoints:null,
        proposalCount:others.filter(item=>item.status==='pending').length+ops.length },
        extra: [...ops, audit(store, 'job.complete', key, { drafts: ops.length })] };
    });
  } catch (error) {
    if (!signal.aborted) await attemptUpdate(store, key, attemptId, () => ({ patch: { state: 'failed', error: safeError(error) } }));
  } finally { active.delete(activeKey); }
}

function modeIsFallback(job,env) {
  return (job.captureMode || env.captureDefaultMode)==='smart';
}

export async function searchWorkspace(store, env, query, options = {}) {
  const { assets: supplied, mode = 'hybrid', limit = 60, signal } = options;
  const [assets, settings] = await Promise.all([supplied ?? store.all('assets'), store.get('settings','workspace')]);
  const models = config(env, settings);
  const vectors = {};
  if (models.embedding && settings?.allowAI && ['semantic','hybrid'].includes(mode)) {
    const versions = new Map(assets.map(asset => [asset.id, asset.versionId]));
    for (const vector of await store.all('embeddings', { model: models.indexKey })) {
      if (versions.get(vector.id) === vector.versionId) vectors[vector.id] = vector;
    }
  }
  let queryVector;
  let embeddingError = '';
  if (query.trim() && Object.keys(vectors).length) {
    try {
      const response = await models.provider.embed({ input: [query], signal });
      queryVector = response.vectors[0];
      await recordUsage(store,{ kind:'search', model:response.model, supplier:env.AI_PROVIDER,usage:response.usage });
    } catch (error) { embeddingError = safeError(error); }
  }
  const metadata = new Map((await store.all('sources')).map(source => [source.id, source]));
  const annotated = assets.map(asset => ({ ...asset, sources: asset.sourceIds.map(key => metadata.get(key)).filter(Boolean) }));
  return {
    results: searchAssets(annotated, query, { mode, limit, vectors, queryVector, aliases: settings?.aliases }),
    semanticAvailable: Boolean(queryVector || (!query && Object.keys(vectors).length)), embeddingError,
  };
}

export async function buildIndex(store, env, assetId, { maxAssets = 12 } = {}) {
  const setting = await store.get('settings','workspace');
  const models = config(env, setting);
  if (!setting.allowAI || !models.embedding) throw new Problem(409, '启用模型传输并配置 Embedding 模型后才能建立索引。');
  const [assets, existing] = await Promise.all([
    assetId ? [await requireRow(store,'assets',assetId)] : store.all('assets',{ status:'active' }),
    store.all('embeddings',{ model:models.indexKey }),
  ]);
  const known = new Map(existing.map(item => [item.id,item]));
  const pending = assets.filter(asset => asset.status === 'active' && known.get(asset.id)?.versionId !== asset.versionId);
  let updated = 0;
  for (const asset of pending.slice(0,maxAssets)) {
    const text = [asset.title,asset.summary,asset.category,asset.tags.join(' '),asset.body,asset.details,
      ...(asset.promptVariants ?? []).flatMap(item=>[item.title,item.body,item.details])].filter(Boolean).join('\n');
    const fingerprint = await hash(text);
    const cached = known.get(asset.id);
    const result = cached?.fingerprint === fingerprint ? { vectors: cached.values, model: cached.model } :
      await models.provider.embed({ input: chunkText(text).slice(0,48).map(item => item.text) });
    if (cached?.fingerprint !== fingerprint) await recordUsage(store,{kind:'index', model:result.model,supplier:env.AI_PROVIDER,usage:result.usage, assetId:asset.id});
    const saved = await store.mutate(async () => {
      const latest = await store.get('assets',asset.id);
      if (latest?.versionId !== asset.versionId || latest.status !== 'active') return { value:false };
      const vector = { id:asset.id, versionId:asset.versionId, model:models.indexKey, values:result.vectors,
        fingerprint, updatedAt:now() };
      return { ops:[store.put('embeddings',vector)], value:true };
    });
    if (saved) updated++;
  }
  return { updated, remaining: pending.length - updated, total: assets.length, model: models.embeddingModel };
}
