import { createStore, Problem, id, now } from './store.mjs';
import { removeSeedExamples, seed } from './seed.mjs';
import { readOnboarding, updateOnboarding } from './onboarding.mjs';
import {
  assetAction, audit, batchAssets, batchCollections, changeCollection, createAsset, createAssets, editAsset, editPromptVariant, isFavoritePatch, makeAsset, object,
  proposalAction, proposalDetail, recent, requireRow, saveSettings, str, strings, writeVersion,
} from './domain.mjs';
import { batchJobs, buildIndex, config, intake, jobAction, runNext, searchWorkspace, verifyCapturedArticle } from './ingestion.mjs';
import { exportMarkdown, importMarkdown, makeBackup, MAX_BACKUP_SIZE, restoreBackup } from './backup.mjs';
import { renderTemplate } from './variables.mjs';
import { diffLines } from './diff.mjs';
import { archiveSourceSections, prepareApprovedSection, saveSourceArticle, stageArticlePromptProposals } from './source-library.mjs';
import { archiveSourceFigure, readFileBytes } from './source-media.mjs';
import { saveArticleLayout } from './article-layout.mjs';
import { attachArticleIllustration } from './article-illustration.mjs';
import { createCaptureVault, createModelVault, describe, modelEnvironment, modelTarget } from './model-connection.mjs';
import { captureMode, cloudTools, createCloudClient, routeCloudCapture } from './crawl-cloud.mjs';
import { nativeTools, runNativeCaptureTool } from './native-capture-tools.mjs';
import { exploreCaptureScope } from './capture-research.mjs';
import { createProvider, ProviderError } from './provider.mjs';
import { articlePromptDrafts, redoArticlePromptDrafts } from './article-prompts.mjs';
import { articleAuthorProfile, authorNeedsName, authorProfiles, completedWebsiteBookmark, deleteSavedLink, fallbackAuthorName, followAuthor, linkProfile, publicAvatar, saveWebsite, websiteEvidence, websitePurpose } from './saved-links.mjs';
import { supportedProfile } from './profile-metadata.mjs';
import { browserWebsiteUrl } from './source-url.mjs';
import { intakeInspector, organizeLink, withLinkRecognition } from './link-intake.mjs';
import { readWebsiteIcon, websiteIconTypes } from './website-icon.mjs';
import { assistantRoute } from './assistant-runtime.mjs';
import { captureRuleRoute } from './capture-rules.mjs';
import { mcpAccessRoute, nativeMcp } from './mcp.mjs';
import { toolDefinitions } from './tool-registry.mjs';
import { promptContent, promptTypes } from '../web/prompt-content.js';

const defaultHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
const json = (data, status = 200) => Response.json(data, { status, headers: defaultHeaders });

async function readBody(request, limit = 7 * 1024 * 1024) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new Problem(415,'请求需要 application/json。');
  }
  if (Number(request.headers.get('content-length')) > limit) throw new Problem(413, '请求超过大小限制。');
  const reader = request.body?.getReader();
  if (!reader) return {};
  const decoder = new TextDecoder();
  let raw = '';
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > limit) {
        await reader.cancel();
        throw new Problem(413, '请求超过大小限制。');
      }
      raw += decoder.decode(chunk.value, { stream:true });
    }
    raw += decoder.decode();
    return raw.trim() ? object(JSON.parse(raw)) : {};
  } catch (error) {
    if (error instanceof SyntaxError) throw new Problem(400, '请求中的 JSON 无法解析。');
    throw error;
  }
}

function checkOrigin(request, url) {
  const origin = request.headers.get('origin');
  if (['cross-site','same-site'].includes(request.headers.get('sec-fetch-site')) || (origin && origin !== url.origin)) {
    throw new Problem(403,'只允许从当前站点提交变更。');
  }
}

async function state(store, env, capture, guest, hosted) {
  const revision = await store.revision();
  const [assets, collections, sources, jobs, proposals, compositions, usage, audit, savedLinks, prefs] =
    await Promise.all([
      ...['assets','collections','sources','jobs','proposals','compositions','usage','audit','saved_links'].map(table => store.all(table)),
      store.get('settings','workspace'),
    ]);
  const models = config(env,prefs);
  const currentIds = new Set(assets.filter(asset => asset.status === 'active').map(asset => asset.versionId));
  const indexed = models.indexKey ? await store.indexedCount(models.indexKey) : 0;
  const tags = [...new Set(assets.flatMap(asset => asset.tags))].sort((a,b) => a.localeCompare(b,'zh-CN'));
  const promptCount = assets.filter(asset => asset.status !== 'trash' && ['prompt','image','system'].includes(asset.type)).length;
  const assetCount = assets.filter(asset => asset.status !== 'trash').length;
  const sourceSummaries = sources.map(({ text, ...source }) => ({ ...source, hasText: Boolean(text?.trim()) }));
  return { revision, assets: recent(assets, 'updatedAt'), collections, sources: recent(authorProfiles(sourceSummaries)),
    jobs: recent(jobs.map(({checkpoints,...job})=>job)),savedLinks:guest ? [] : recent(savedLinks.filter(item=>!item.unfollowed),'updatedAt'),
    proposals: recent(proposals), compositions: recent(compositions), usage: recent(usage).slice(0,100),
    audit: recent(audit).slice(0,100), settings: prefs, tags, stats: { promptCount, assetCount }, index: { indexed, total: currentIds.size, model: models.embeddingModel ?? '' },
    capabilities: { chat: models.chat, embedding: models.embedding, arbitraryCapture: Boolean(capture), guest, hosted,
      modelName:models.chat ? (env.AI_MODEL || prefs.chatModel) : '' } };
}

async function usageSummary(store,month,provider='') {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) throw new Problem(400,'月份格式无效。');
  const [usage,auditRows,settings,budget]=await Promise.all([
    store.all('usage'),store.all('audit'),store.get('settings','workspace'),store.get('model_budget',month),
  ]);
  const monthly = usage.filter(item=>item.createdAt?.startsWith(month));
  const cloudCalls = monthly.filter(item=>item.kind==='capture-cloud');
  const entries=recent(monthly.filter(item=>item.kind!=='capture-cloud'));
  const providers=[...new Set(entries.map(item=>item.supplier || 'unknown'))];
  const filtered=entries.filter(item=>!provider || (item.supplier || 'unknown')===provider);
  const tokens=row=>Number.isFinite(row.usage?.total_tokens)?row.usage.total_tokens:0;
  const sum=values=>values.reduce((total,row)=>total+tokens(row),0);
  const group=(key)=>[...Map.groupBy(filtered,key)].map(([name,rows])=>({name,tokens:sum(rows),requests:rows.length}));
  const approved=auditRows.filter(row=>!row.imported && row.createdAt?.startsWith(month));
  return {month,providers,provider,tokens:sum(filtered),requests:filtered.length,usageKnown:filtered.filter(row=>row.usage?.total_tokens!==undefined).length,
    cost:'unknown',captureCount:approved.filter(row=>row.action==='capture.submit').length,mcpCount:approved.filter(row=>row.action==='mcp.call').length,
    cloud:{calls:cloudCalls.length,reportedCredits:cloudCalls.reduce((sum,row)=>sum+(row.cloudCredits ?? 0),0),
      unknownCalls:cloudCalls.filter(row=>row.cloudCredits===null).length},
    byDay:group(row=>row.createdAt.slice(0,10)).sort((a,b)=>a.name.localeCompare(b.name)),byTask:group(row=>row.kind || 'unknown'),
    entries:filtered.filter(row=>!settings?.recentUsageClearedAt || row.createdAt>settings.recentUsageClearedAt).slice(0,100),budget:{limit:settings?.monthlyTokens ?? 0,used:budget?.used ?? 0,
      reserved:Object.values(budget?.active ?? {}).reduce((sum,item)=>sum+item.estimated,0)}};
}

async function makeComposition(store, input) {
  const title = str(input.title,180,'组合名称',{required:true});
  if (!Array.isArray(input.assetIds) || input.assetIds.length < 1 || input.assetIds.length > 32) throw new Problem(400,'请选择 1 至 32 个组合模块。');
  const assetIds = input.assetIds.map(key => str(key,100,'资产',{required:true}));
  const values = object(input.values ?? {});
  return store.mutate(async () => {
    const assets = await Promise.all(assetIds.map(key => requireRow(store,'assets',key)));
    if (assets.some(asset => asset.status === 'trash')) throw new Problem(409,'组合中有资产已移入回收站。');
    const template = assets.map(asset => promptTypes.includes(asset.type) ? promptContent(asset).prompt : asset.body).filter(Boolean).join('\n\n');
    const rendered = renderTemplate(template,values);
    const composition = { id:id(), title, assetIds, values, createdAt:now() };
    const ops = [store.put('compositions',composition,true),audit(store,'composition.save',composition.id)];
    let asset;
    if (input.saveAsTemplate) {
      if (rendered.missing.length) throw new Problem(400,'请填写必填变量。');
      asset = makeAsset({title,type:'prompt',category:'组合模板',summary:'由组合工作台保存',body:template,tags:['组合']});
      ops.push(...writeVersion(store,asset,'用户','保存为组合模板'));
    }
    return {value:{...composition,asset},ops};
  });
}

async function tagsAction(store, input) {
  const from = str(input.from,60,'原标签',{required:true});
  const to = input.to == null ? '' : str(input.to,60,'目标标签',{required:true});
  if (from === to) throw new Problem(400, '请选择不同的标签。');
  return store.mutate(async () => {
    const assets = (await store.all('assets')).filter(asset => asset.tags.includes(from));
    const ops = [];
    const settings = await store.get('settings','workspace');
    if (to) {
      const existing = Object.hasOwn(settings.aliases,to) ? settings.aliases[to] : [];
      const values = [...new Set([...(Array.isArray(existing) ? existing : [existing]), from])].slice(0,20);
      settings.aliases = { ...settings.aliases, [to]:values };
      ops.push(store.put('settings',settings));
    }
    for (const asset of assets) {
      const updated = { ...asset, tags:[...new Set(asset.tags.map(tag => tag === from ? to : tag).filter(Boolean))],
        updatedAt:now(), versionId:id(), version:asset.version + 1 };
      ops.push(...writeVersion(store,updated,'用户',to ? '合并标签' : '移除标签'));
    }
    return {value:{updated:assets.length},ops:[...ops,audit(store,'tags.change',from,{to})]};
  });
}

async function fileResponse(store,file) {
  const display = ['image/png','image/jpeg','image/gif','image/webp'].includes(file.type);
  const binary = await readFileBytes(store,file);
  return new Response(binary, {headers:{
    ...defaultHeaders,
    'Content-Type': display ? file.type : 'application/octet-stream',
    'Content-Disposition': (display ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(file.name),
    'Content-Security-Policy': "default-src 'none'; sandbox",
  }});
}

const publicDemoOwner = 'public:promptspace:demo';
const guestRoutes = new Set(['state','search','assets','collections','sources','proposals']);
const modelRoutes = new Set(['state','search','assets','proposals','sources','capture','jobs','index','assistant','capture-rules','mcp','websites','authors']);

export function createApplication({ db, identify, describeIdentity, env:defaults = {}, vaultKey, relayFetch, allowRelay, relayShortcutOwner, capture:legacyCapture, crawlEngine,
  cloudFetch, cloudHosts, downloadImage, downloadIcon, inspect, inspectStructure, hosted = false, publicDemo = false, releaseStage = 3, schedule = task => void task.catch(console.error) }) {
  const background = task => schedule(Promise.resolve(task).catch(error => {
    console.error('[PromptSpace]', error?.name ?? 'Background error');
  }));
  return async (request, channel) => {
    try {
      const url = new URL(request.url);
      const method = request.method;
      const [, root, routeName, key, action, extra] = url.pathname.split('/');
      const credentials = channel?.clientId ? channel : undefined;
      const mcp = hosted && ((channel==='native-mcp' && url.pathname==='/mcp') || (credentials && url.pathname==='/mcp/client'));
      const route = mcp ? 'mcp' : routeName;
      if (!mcp && (root !== 'api' || extra || !route || route==='mcp')) throw new Problem(404,'找不到该接口。');
      if ((releaseStage<2 && ['assistant','capture-rules','crawl-engine','capture-cloud','capture-tools','tools','usage'].includes(route)) ||
        (releaseStage<3 && ['mcp','mcp-access'].includes(route))) throw new Problem(404,'此功能尚未在当前批次启用。');
      if (!['GET','HEAD','POST','PATCH','DELETE'].includes(method)) throw new Problem(405,'不支持的请求方法。');
      if (!mcp) checkOrigin(request,url);
      if (mcp && method!=='POST') return new Response(null,{status:405,headers:{Allow:'POST'}});
      const identity = await identify(request);
      if (mcp && !identity) {
        const result = await nativeMcp({store:null,body:await readBody(request,262144),origin:url.origin});
        return result ? json(result) : new Response(null,{status:202});
      }
      const guest = !identity && publicDemo;
      if ((!identity && !guest) || (guest && (method !== 'GET' || !guestRoutes.has(route)))) {
        throw new Problem(401,'请登录后访问个人资产或提交改动。');
      }
      const owner = guest ? publicDemoOwner : identity;
      if (route === 'session' && method === 'GET' && !key) return json({workspaceId: hosted ? owner : null});
      const store = createStore(db,owner);
      if (route === 'workspace-revision' && method === 'GET' && !key) return json({revision:await store.revision()});
      if (route === 'files' && key && !action && method === 'GET') {
        return await fileResponse(store,await requireRow(store,'files',key));
      }
      if (route==='websites' && key && action==='icon' && method==='GET') {
        const website = await requireRow(store,'saved_links',key);
        if (website.kind!=='website') throw new Problem(404,'找不到该网站。');
        const icon = downloadIcon && await readWebsiteIcon(website.url,inspect ?? (()=>({})),downloadIcon,request.signal).catch(()=>null);
        const headers = {...defaultHeaders,'Content-Security-Policy':"default-src 'none'; sandbox",
          'Cache-Control':icon ? 'private, max-age=86400' : 'private, max-age=900'};
        return icon && websiteIconTypes.has(icon.type) ? new Response(icon.data,{headers:{...headers,'Content-Type':icon.type}}) :
          new Response(null,{status:404,headers});
      }
      if (route==='authors' && key && action==='avatar' && method==='GET') {
        const author = await requireRow(store,'saved_links',key);
        if (author.kind!=='author' || author.unfollowed) throw new Problem(404,'找不到该作者。');
        const signal = AbortSignal.any([request.signal,AbortSignal.timeout(5500)]);
        let portrait = publicAvatar(author.avatarUrl);
        if (!portrait && inspect && downloadImage) {
          for (const profile of author.profiles.slice(0,2)) {
            const metadata = await Promise.resolve().then(()=>inspect(profile.url,{evidence:true,signal})).catch(()=>null);
            portrait = publicAvatar(metadata?.avatarUrl);
            if (portrait || signal.aborted) break;
          }
        }
        const avatar = portrait && downloadImage && await downloadImage(portrait,signal,512*1024).catch(()=>null);
        const headers = {...defaultHeaders,'Content-Security-Policy':"default-src 'none'; sandbox",
          'Cache-Control':avatar ? 'private, max-age=3600' : 'private, max-age=120'};
        return avatar ? new Response(Uint8Array.from(atob(avatar.data),value=>value.charCodeAt(0)),{headers:{...headers,'Content-Type':avatar.type}}) :
          new Response(null,{status:404,headers});
      }
      if (!await store.get('settings','workspace')) await seed(store,{welcome:!guest});
      const input = async () => readBody(request, route === 'import' ? MAX_BACKUP_SIZE + 4096 : undefined);
      if (route === 'onboarding' && !key) {
        if (method === 'GET') return json(await readOnboarding(store));
        if (method === 'PATCH') return json(await updateOnboarding(store,object(await input())));
      }
      await removeSeedExamples(store);
      const cloudVault = createCaptureVault(db,owner,guest ? undefined : vaultKey);
      const cloudSettings = ['capture-cloud','crawl-engine','capture-rules','capture','jobs','assistant','mcp','sources','websites','authors'].includes(route) ?
        await store.get('settings','capture-cloud-options') ?? {} : {};
      const cloud = createCloudClient({store,vault:cloudVault,settings:cloudSettings,fetchImpl:cloudFetch,extraHosts:cloudHosts,downloadImage});
      const inspectIntake = intakeInspector(inspect,crawlEngine,cloudSettings.cloudFallback ? cloud : null);
      const capture = legacyCapture || cloudSettings.mode==='cloud' ? routeCloudCapture(legacyCapture,cloud,cloudSettings) : legacyCapture;
      if (route==='capture-tools' && !action) {
        if (!key && method==='GET') return json({tools:nativeTools});
        if (key==='test' && method==='POST') {
          const values = object(await input());
          const tool = str(values.tool,60,'采集工具',{required:true});
          if (!nativeTools.some(item=>item.id===tool)) throw new Problem(400,'找不到采集工具。');
          const start = Date.now();
          const result = await runNativeCaptureTool(tool,str(values.input,2048,'工具输入',{required:true}),
            {signal:request.signal,capture:legacyCapture});
          return json({engine:'独立采集',durationMs:Date.now()-start,result});
        }
      }
      if (route==='capture-cloud' && !action) {
        const scope = 'capture-cloud-options';
        const connection = 'capture-cloud-test';
        if (method==='GET' && !key) {
          const status = await cloudVault.status().catch(error=>({ready:true,configured:false,error:error.message}));
          const month = await store.get('settings','capture-credit-'+now().slice(0,7));
          return json({...status,mode:cloudSettings.mode || 'local',cloudFallback:cloudSettings.cloudFallback===true,
            monthlyCredits:cloudSettings.monthlyCredits ?? 0,taskCredits:cloudSettings.taskCredits ?? 0,
            lastTest:await store.get('settings',connection),usage:month ? {credits:month.actual,unsettled:month.unsettled,calls:month.calls} : null,tools:cloudTools});
        }
        if (method==='PATCH' && !key) return json(await cloudVault.save(store,await input()));
        if (method==='DELETE' && !key) return json(await cloudVault.clear(store));
        if (method==='PATCH' && key==='options') {
          const values = object(await input());
          const mode = captureMode(values.mode);
          const month = values.monthlyCredits;
          const task = values.taskCredits;
          if (!mode || typeof values.cloudFallback!=='boolean' || !Number.isFinite(month) || month<0 || month>10000 ||
              !Number.isFinite(task) || task<0 || task>25 || task>month) throw new Problem(400,'请检查运行模式及积分上限。');
          const record = {id:scope,mode,cloudFallback:values.cloudFallback,monthlyCredits:month,taskCredits:task};
          await store.mutate(async()=>({ops:[store.put('settings',record),audit(store,'capture.cloud.options','crawl4ai')]}));
          return json(record);
        }
        if (method==='POST' && key==='test') {
          const selected = await cloudVault.read();
          if (!selected) throw new Problem(409,'请先保存密钥。');
          let tested;
          try {
            const info = await cloud.balance(request.signal);
            tested = {ok:true,balance:info.balance,allowance:info.allowance};
          } catch (error) {
            request.signal.throwIfAborted();
            tested = {ok:false,reason:error instanceof Problem ? error.message : 'Cloud 返回无法读取。'};
          }
          await store.mutate(async()=>{
            if ((await cloudVault.read())?.version!==selected.version) throw new Problem(409,'密钥已变化，请重新测试。');
            return {ops:[store.put('settings',{id:connection,...tested,at:now()})]};
          });
          return json(tested);
        }
        if (method==='POST' && key==='tool') {
          const values = object(await input());
          if (values.confirmCredits!==true) throw new Problem(400,'请确认本次调用使用自己的 Cloud 积分。');
          const result = await cloud.run(str(values.tool,60,'工具',{required:true}),str(values.input,2048,'工具输入',{required:true}),
            {signal:request.signal,fresh:values.fresh===true});
          const preview = result.payload.rows ?? result.payload.data?.markdown ?? result.payload.data;
          return json({credits:result.credits,receipt:result.receipt,cached:result.cached,preview:
            typeof preview==='string' ? preview.slice(0,12000) : JSON.stringify(preview ?? null).slice(0,12000)});
        }
      }
      const assetPatch = route === 'assets' && key && !action && method === 'PATCH' ? await input() : null;
      if (assetPatch && isFavoritePatch(assetPatch)) return json(await editAsset(store,key,assetPatch));
      const vault = createModelVault(db,owner,guest ? undefined : vaultKey,allowRelay);
      if (route === 'model-connection' && !action) {
        if (key === 'discover' && method === 'POST') {
          if (!vault.ready) throw new Problem(503,'密钥存储尚未启用。');
          const {type, baseUrl:address, apiKey:keyInput, profileId} = await input();
          const baseUrl=modelTarget(type,type==='relay' ? str(address,512,'接口地址') : '',allowRelay);
          const saved=profileId && !keyInput ? await vault.read(str(profileId,100,'连接记录')) : null;
          const apiKey=str(keyInput || (saved?.baseUrl===baseUrl && saved.type===type ? saved.apiKey : ''),1024,'API Key',{required:true});
          if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new Problem(400,'API Key 含有无效字符。');
          const profile={type,baseUrl,apiKey};
          const env=await modelEnvironment({...defaults,AI_TIMEOUT_MS:8000},profile,relayFetch);
          const models=await createProvider({baseUrl,apiKey,fetchImpl:env.modelFetch,timeoutMs:8000}).listModels({signal:request.signal});
          return json({models});
        }
        if (!key && method === 'PATCH') return json(await vault.save(store,await input()));
        if (method === 'DELETE') {
          await vault.clear(store,key);
          return json({cleared:true});
        }
        if (key === 'activate' && method === 'POST') {
          const {id:profileId} = await input();
          return json(await vault.activate(store,str(profileId,100,'连接记录',{required:true})));
        }
        if (key === 'test' && method === 'POST') {
          const {id:requestedId} = request.headers.has('content-type') ? await input() : {};
          const profileId = str(requestedId,100,'连接记录');
          const profile = await vault.read(profileId || undefined);
          if (!profile) throw new Problem(profileId ? 404 : 409,profileId ? '找不到这条连接记录。' : '请先保存模型连接。');
          const models = config(await modelEnvironment(defaults,profile,relayFetch));
          try {
            await models.provider.chat({messages:[{role:'user',content:'Reply with OK.'}],signal:request.signal,json:false});
          } catch (error) {
            const message = error instanceof ProviderError ? `连接测试失败：${error.message}。` : '连接测试失败。请稍后重试。';
            if (!request.signal.aborted) await vault.recordTest(store,profile,'failed',message);
            throw new Problem(502,message);
          }
          const connection = await vault.recordTest(store,profile,'success','文本模型已正常响应。');
          return json({connected:true,connection});
        }
      }
      let profile = null;
      let connectionError = '';
      let connections = [];
      if (vault.ready && modelRoutes.has(route)) {
        try {
          if (route === 'state') ({profile,connections}=await vault.snapshot());
          else profile = await vault.read();
        }
        catch (error) {
          if (!(error instanceof Problem)) throw error;
          connectionError = error.message;
        }
      }
      const env = {...(connectionError ? {} : await modelEnvironment(defaults,profile,relayFetch)),budgetStore:store,
        captureRulesEnabled:releaseStage>=2,captureDefaultMode:cloudSettings.mode};
      if (mcp) {
        const result = await nativeMcp({store,credentials,body:await readBody(request,262144),env,signal:request.signal,
          capture,inspect,schedule:background,origin:url.origin});
        return result ? json(result) : new Response(null,{status:202});
      }
      if (route==='assistant') {
        const resolveModel = async selected=>{
          if (!selected) return env;
          const profile = await vault.read(selected);
          if (!profile) throw new Problem(409,'所选模型连接已不可用，请切换后重试。');
          return {...await modelEnvironment(defaults,profile,relayFetch),budgetStore:store};
        };
        const output=await assistantRoute({store,key,action,method,input:['POST','PATCH'].includes(method)?await input():{},env,
          signal:request.signal,schedule:background,capture,inspect:inspectIntake,resolveModel});
        return output instanceof Response ? output : json(output);
      }
      if (route==='capture-rules') {
        return json(await captureRuleRoute({store,key,action,method,input:['POST','PATCH'].includes(method)?await input():{},env,
          signal:request.signal,capture,inspectStructure,crawlEngine,cloud}));
      }
      if (route==='crawl-engine' && !action) {
        if (method==='GET' && !key) {
          const status = crawlEngine ? await crawlEngine.status(request.signal) : {configured:false,connected:false};
          const prefs = await store.get('settings','crawl-engine-options');
          return json({...status,fallback:Boolean(crawlEngine?.fallback && prefs?.fallback!==false),
            fallbackEditable:Boolean(crawlEngine?.fallback),lastTest:await store.get('settings','crawl-engine-test') ?? null});
        }
        if (method==='PATCH' && !key) {
          const values = object(await input());
          if (!crawlEngine?.fallback || typeof values.fallback!=='boolean') throw new Problem(400,'当前无法更改失败补救。');
          await store.mutate(async()=>({value:null,ops:[store.put('settings',{id:'crawl-engine-options',fallback:values.fallback})]}));
          return json({fallback:values.fallback});
        }
        if (method==='POST' && key==='test') {
          if (!crawlEngine) throw new Problem(409,'通用采集服务尚未配置。');
          const values = object(await input());
          const start = Date.now();
          let result;
          try {
            const data = await crawlEngine.capture(str(values.url,2048,'测试网址',{required:true}),{signal:request.signal});
            result = {ok:true,textLength:data.text.length,mediaCount:data.media.length,title:data.title};
          } catch (error) {
            if (request.signal.aborted) throw error;
            result = {ok:false,reason:String(error.message).slice(0,220)};
          }
          result.at = now();
          result.durationMs = Date.now()-start;
          await store.mutate(async()=>({value:null,ops:[store.put('settings',{id:'crawl-engine-test',...result})]}));
          return json(result);
        }
        if (method==='POST' && key==='discover') {
          const values = object(await input());
          const url = str(values.url,2048,'起始网址',{required:true});
          const depth = values.depth ?? 1;
          return json(await exploreCaptureScope(url,{capture:legacyCapture,depth,
            signal:request.signal,keyword:str(values.keyword,100,'路径关键词')}));
        }
      }
      if (route==='mcp-access') {
        const hasInput = method==='PATCH' || (method==='POST' && key==='clients');
        return json(await mcpAccessRoute({store,hosted,key,action,method,input:hasInput?object(await input()):{}}));
      }
      if (route==='tools' && !key && method==='GET') return json({tools:toolDefinitions});
      if (route==='usage' && !key && method==='GET') return json(await usageSummary(store,
        url.searchParams.get('month') || now().slice(0,7),str(url.searchParams.get('provider'),80,'模型供应商')));
      const queue = async (articleOnly=false) => {
        if (hosted && !articleOnly) {
          const prefs = await store.get('settings','workspace');
          if (prefs.allowAI && config(env,prefs).chat) return;
        }
        background(runNext(store,env,capture,{articleOnly,inspect}));
      };
      const autoIndex = async asset => {
        if (!asset?.id || asset.status !== 'active') return;
        const settings = await store.get('settings','workspace');
        if (settings.allowAI && config(env,settings).embedding) background(buildIndex(store,env,asset.id));
      };
      if (method === 'GET' && !key && route === 'state') {
        const value = await state(store,env,capture,guest,hosted);
        value.capabilities.modelVault = vault.ready;
        if (!guest && hosted && relayShortcutOwner===owner) value.relayShortcut='https://apinebula.ai/wn360g';
        value.capabilities.releaseStage = releaseStage;
        value.modelConnection = describe(profile);
        value.modelConnections = connections;
        value.modelConnectionError = connectionError;
        const displayName = !guest && describeIdentity?.(request);
        if (hosted && displayName) value.accountDisplayName=displayName;
        value.profile = guest ? null : {name:displayName || (hosted?'我的账户':'本地用户'),authType:hosted?'ChatGPT':'本地工作区'};
        if (value.jobs.some(job => job.state === 'queued' || job.state === 'running')) {
          await queue(value.jobs.some(job=>job.articleOnly && job.state==='queued'));
        }
        return json(value);
      }
      if (method === 'GET' && !key && route === 'search') {
        const q = str(url.searchParams.get('q'),500,'查询');
        const mode = url.searchParams.get('mode') ?? 'hybrid';
        if (!['hybrid','exact','fuzzy','semantic'].includes(mode)) throw new Problem(400,'无效的检索模式。');
        const type=url.searchParams.get('type'), status=url.searchParams.get('status') ?? 'active', tag=url.searchParams.get('tag');
        const source=url.searchParams.get('source'), since=url.searchParams.get('since');
        const assets=(await store.all('assets')).filter(asset =>
          (status === 'all' || status === asset.status) && (!type || type === asset.type) && (!tag || asset.tags.includes(tag)) &&
          (!source || asset.sourceIds.includes(source)) && (!since || asset.createdAt >= since));
        const result=await searchWorkspace(store,env,q,{ assets,mode,limit:80,signal:request.signal });
        const byId=new Map(assets.map(asset=>[asset.id,asset]));
        return json({...result,results:result.results.map(hit=>({...hit,asset:byId.get(hit.id)}))});
      }
      if (route === 'assets') {
        let result;
        if (method === 'PATCH' && key && action === 'prompt-variant') {
          return json(await editPromptVariant(store,key,await input()));
        }
        if (method === 'POST' && key && action === 'illustration') {
          return json(await attachArticleIllustration(store,key,await input()));
        }
        if (method === 'POST' && key === 'batch' && !action) return json(await batchAssets(store,await input()));
        if (method === 'POST' && key === 'batch-create' && !action) {
          const batch = await createAssets(store,await input());
          for (const asset of batch.assets) await autoIndex(asset);
          return json(batch,201);
        }
        if (method === 'POST' && !key) result=await createAsset(store,await input());
        else if (method === 'GET' && key && !action) return json(await requireRow(store,'assets',key));
        else if (method === 'GET' && key && action === 'compare') {
          await requireRow(store,'assets',key);
          const [from,to] = await Promise.all(['from','to'].map(name =>
            requireRow(store,'versions',str(url.searchParams.get(name),100,'版本',{required:true}))));
          if (from.assetId !== key || to.assetId !== key) throw new Problem(404,'找不到该资产版本。');
          return json({from,to,diff:diffLines(from.snapshot.body,to.snapshot.body)});
        } else if (method === 'GET' && key && action === 'versions') {
          await requireRow(store,'assets',key);
          return json((await store.all('versions',{asset_id:key})).sort((a,b)=>b.n-a.n));
        } else if (assetPatch) result=await editAsset(store,key,assetPatch);
        else if (method === 'POST' && key && ['restore','duplicate','use'].includes(action)) {
          result=await assetAction(store,key,action,action === 'restore' ? await input() : {});
        } else if (method === 'DELETE' && key && !action) return json(await assetAction(store,key,'delete',{}));
        else throw new Problem(404,'找不到该资产操作。');
        await autoIndex(result);
        return json(result,method === 'POST' && !key ? 201 : 200);
      }
      if (route === 'collections' && key === 'batch' && !action && method === 'POST') {
        return json(await batchCollections(store,await input()));
      }
      if (route === 'collections' && !action && ((method === 'POST' && !key) || (key && ['PATCH','DELETE'].includes(method)))) {
        return json(await changeCollection(store,key,method,method === 'DELETE' ? {} : await input()));
      }
      if (route === 'capture' && method === 'POST' && !key) {
        const submitted=await input();
        const requestedMode = captureMode(submitted.captureMode);
        const managedMode = requestedMode || (cloudSettings.mode==='cloud' ? 'cloud' : 'smart');
        if (submitted.mode==='auto' && !submitted.articleOnly && !submitted.text?.trim?.() && !submitted.files?.length) {
          const urls = strings(submitted.urls,12,2048);
          if (!urls.length) throw new Problem(400,'请填写需要收集的网址。');
          const inspectCapture = requestedMode==='local' ? intakeInspector(inspect,crawlEngine) : inspectIntake;
          const articleURLs = [];
          const savedLinks = [];
          for (const link of urls) {
            const existing = !submitted.title && await completedWebsiteBookmark(store,link);
            if (existing) {savedLinks.push(existing);continue;}
            const {kind,metadata,category} = await organizeLink(store,link,{env,inspect:inspectCapture,signal:request.signal});
            if (kind==='article') articleURLs.push(link);
            else if (kind==='author') savedLinks.push(await followAuthor(store,{urls:[link],description:metadata.description},async()=>metadata,request.signal));
            else savedLinks.push(await saveWebsite(store,{url:link,category,title:urls.length===1 ? submitted.title : ''},metadata,{enrich:true}));
          }
          const result = articleURLs.length ? await intake(store,{urls:articleURLs,title:urls.length===1 ? submitted.title : '',articleOnly:true,autoOrganize:true,captureMode:managedMode}) : {jobs:[]};
          if (result.jobs.length) await queue(true);
          return json({...result,savedLinks},202);
        }
        const result=await intake(store,submitted.articleOnly && !submitted.text?.trim?.() && !submitted.files?.length ?
          {...submitted,autoOrganize:true,captureMode:managedMode} : submitted);
        await queue(submitted.articleOnly===true);
        return json(result,202);
      }
      if (route === 'jobs' && key === 'process' && !action && method === 'POST') {
        await runNext(store,env,capture,{inspect});
        return json({processed:true});
      }
      if (!action && route === 'authors') {
        if (!key && method==='POST') {
          const values = object(await input());
          let hasName = Boolean(values.name || values.sourceId);
          const readProfile = async (link,options)=>{
            if (hasName) return inspect?.(link,options) ?? {};
            const {metadata} = await organizeLink(store,link,{env,inspect:inspectIntake,signal:options.signal,authorOnly:true});
            hasName = Boolean(metadata.author || metadata.title);
            return metadata;
          };
          return json(await followAuthor(store,values,readProfile,request.signal),201);
        }
        if (key && method==='PATCH') return json(await followAuthor(store,{...await input(),id:key},inspect,request.signal));
        if (key && method==='DELETE') return json(await deleteSavedLink(store,key,'author'));
      }
      if (route==='authors' && key && action==='identify-browser' && method==='POST') {
        const current = await requireRow(store,'saved_links',key);
        if (current.kind!=='author' || current.unfollowed) throw new Problem(404,'找不到该作者。');
        const values = object(await input());
        const profile = linkProfile(values.profile);
        const matched = current.profiles.find(item=>item.canonical===profile.canonical);
        const rendered=values.pageUrl ? supportedProfile(values.pageUrl) : (profile.platform==='小红书' ? profile : null);
        if (!supportedProfile(profile.canonical) || !matched || rendered?.canonical!==matched.canonical) throw new Problem(422,'浏览器返回的主页与原作者不匹配。');
        const avatarOnly=values.avatarOnly===true;
        const detailsOnly=values.detailsOnly===true;
        if (current.updatedAt!==values.updatedAt || (detailsOnly && current.description) ||
            (!avatarOnly && !detailsOnly && !authorNeedsName(current))) throw new Problem(409,'作者资料已变更，请刷新后重试。');
        const avatarUrl = publicAvatar(values.avatarUrl);
        if (avatarOnly && !avatarUrl) throw new Problem(422,'浏览器未读取到可保存的头像。');
        const name = avatarOnly || detailsOnly ? current.name : str(values.name,160,'作者昵称',{required:true});
        if (!avatarOnly && !detailsOnly && ((['小红书','哔哩哔哩'].includes(profile.platform) && name===fallbackAuthorName(matched)) ||
            /^(?:小红书|用户主页|登录|请登录|用户不存在|YouTube|知乎|哔哩哔哩|X|Error|Profile)$/i.test(name))) {
          throw new Problem(422,'浏览器未返回有效的作者昵称。');
        }
        const description = avatarOnly ? undefined : str(values.description,400,'作者简介');
        if (detailsOnly && !description) throw new Problem(422,'已核对作者主页，平台未提供可读取的简介。');
        return json(await followAuthor(store,{id:key,urls:[matched.url],name,description},
          async()=>({author:name,authorVerified:!avatarOnly&&!detailsOnly,avatarUrl}),request.signal,false,current));
      }
      if (route==='websites' && key && action==='identify-browser' && method==='POST') {
        const current=await requireRow(store,'saved_links',key);
        if (current.kind!=='website') throw new Problem(404,'找不到该网站。');
        const values=object(await input());
        const expected=browserWebsiteUrl(current.url);
        const rendered=browserWebsiteUrl(values.pageUrl);
        if (!expected || !rendered || rendered.origin!==expected.origin) throw new Problem(422,'浏览器打开的域名与该收藏不一致。');
        const isDomain = title=>title.toLowerCase().replace(/^www\./,'')===expected.hostname.replace(/^www\./,'');
        if (values.updatedAt!==current.updatedAt || (!current.needsName && !current.needsDetails && (current.description || !isDomain(current.title)))) {
          throw new Problem(409,'收藏已变更，请刷新后重试。');
        }
        const metadata=websiteEvidence(rendered.href,{title:str(values.title,180,'网站名称',{required:true}),siteName:str(values.siteName,160,'网站名称'),
          description:str(values.description,400,'网站简介')});
        const {title}=metadata;
        if (!title || isDomain(title) || /^(?:首页|欢迎|请登录|登录|安全验证|home|loading|untitled|access denied|not found)$/i.test(title)) {
          throw new Problem(422,'浏览器未读取到可验证的网站名称。');
        }
        if (current.needsDetails && !metadata.description) throw new Problem(422,'浏览器读取到网站名称，暂未找到公开的用途简介。');
        const {category,tags}=websitePurpose(current.url,metadata);
        return json(await saveWebsite(store,{url:current.url,category},{...metadata,title,tags},{enrich:true,expected:current}));
      }
      if (['authors','websites'].includes(route) && key && action==='identify' && method==='POST') {
        await requireRow(store,'saved_links',key);
        return await withLinkRecognition(store,key,request.signal,async signal=>{
          const current = await requireRow(store,'saved_links',key);
          if (route==='authors') {
            if (current.kind!=='author' || current.unfollowed) throw new Problem(404,'找不到该作者。');
            const [profile] = current.profiles;
            if (!profile) throw new Problem(422,'请先添加一个公开的作者主页。');
            const detailsOnly=object(await input()).detailsOnly===true;
            if (detailsOnly ? Boolean(current.description) : !authorNeedsName(current)) return json(current);
            let restricted = false;
            for (const page of current.profiles.slice(0,3)) {
              const {metadata} = await organizeLink(store,page.url,{env,inspect:inspectIntake,signal,authorOnly:true});
              restricted ||= metadata.profileRestricted===true;
              const name = metadata.author || metadata.title;
              if (detailsOnly) {
                if (!metadata.authorVerified || !metadata.description) continue;
                signal.throwIfAborted();
                return json(await followAuthor(store,{id:key,urls:[page.url],name:current.name,description:metadata.description},async()=>metadata,signal,false,current));
              }
              if (!name || name.toLowerCase()===new URL(page.url).hostname || (!metadata.authorVerified && name===fallbackAuthorName(page))) continue;
              signal.throwIfAborted();
              return json(await followAuthor(store,{id:key,urls:[page.url],name,description:metadata.description},async()=>metadata,signal,false,current));
            }
            if (!detailsOnly) {
              const sources = await store.all('sources');
              const authors = new Set(sources.filter(source=>source.author && current.profiles.some(page=>articleAuthorProfile(source)?.canonical===page.canonical &&
                source.author!==fallbackAuthorName(page))).map(source=>source.author));
              if (authors.size===1) {
                signal.throwIfAborted();
                return json(await followAuthor(store,{id:key,name:[...authors][0]},undefined,signal,false,current));
              }
            }
            const candidate = current.profiles.find(item=>supportedProfile(item.url));
            if (candidate && hosted) return json({error:restricted?'平台要求登录或验证。':detailsOnly?'站内未读取到作者简介。':'站内未读取到作者昵称。',
              browserProfile:candidate.canonical,updatedAt:current.updatedAt},422);
            if (restricted) throw new Problem(422,'平台要求登录或验证，可使用已登录的浏览器读取主页资料。');
            throw new Problem(422,'暂未找到可核实的作者名称。可稍后重试，或直接编辑。');
          }
          if (current.kind!=='website') throw new Problem(404,'找不到该网站。');
          const host = new URL(current.url).hostname.replace(/^www\./i,'');
          const isHost = value=>String(value ?? '').trim().replace(/^www\./i,'').toLowerCase()===host;
          if (!current.needsName && !current.needsDetails && (current.description || !isHost(current.title))) return json(current);
          const {metadata,category} = await organizeLink(store,current.url,{env,inspect:inspectIntake,signal,websiteOnly:true});
          if (!metadata.title || isHost(metadata.title) || (current.needsDetails && !metadata.description)) {
            if (hosted && browserWebsiteUrl(current.url)) return json({browserWebsite:true,updatedAt:current.updatedAt,
              error:current.needsDetails?'站内未读取到用途简介，可授权浏览器助手补全。':'站内未读取到网站名称，可授权浏览器助手读取。'},422);
            throw new Problem(422,'暂未找到可核实的网站名称。可稍后重试，或直接编辑。');
          }
          signal.throwIfAborted();
          return json(await saveWebsite(store,{url:current.url,category},metadata,{enrich:true,expected:current}));
        });
      }
      if (!action && route === 'websites') {
        if (!key && method==='POST') {
          const values = await input();
          const {metadata,category} = await organizeLink(store,values.url,{env,inspect:inspectIntake,signal:request.signal,websiteOnly:true});
          return json(await saveWebsite(store,{...values,category:values.category || category},metadata,{enrich:true}),201);
        }
        if (key && method==='PATCH') {
          const current = await requireRow(store,'saved_links',key);
          if (current.kind !== 'website') throw new Problem(404,'找不到该网站。');
          return json(await saveWebsite(store,{...await input(),url:current.url}));
        }
        if (key && method==='DELETE') return json(await deleteSavedLink(store,key,'website'));
      }
      if (route === 'jobs' && key === 'batch' && !action && method === 'POST') {
        return json(await batchJobs(store,await input()));
      }
      if (route === 'jobs' && key && ['retry','cancel','pause'].includes(action) && method === 'POST') {
        const result=await jobAction(store,key,action,action === 'retry' ? await input() : {});
        if (action === 'retry') await queue(result.articleOnly===true);
        return json(result);
      }
      if (route === 'sources' && key && method === 'GET') {
        if (!action) return json(await requireRow(store,'sources',key));
        if (action === 'snapshots') return json(recent(await store.all('source_snapshots',{source_id:key})));
      }
      if (route === 'sources' && key && action === 'save' && method === 'POST') {
        const options = await input();
        const result = await saveSourceArticle(store,key,options);
        if (options.library !== true) await autoIndex(result.asset);
        return json(result,result.created ? 201 : 200);
      }
      if (route === 'sources' && key && action === 'figures' && method === 'POST') {
        return json(await archiveSourceFigure(store,key,await input()));
      }
      if (route === 'sources' && key && action === 'verify' && method === 'POST') {
        const result=await verifyCapturedArticle(store,key,await input());
        await queue(true);
        return json(result);
      }
      if (route === 'sources' && key && action === 'layout' && method === 'POST') {
        return json(await saveArticleLayout(store,key,await input()));
      }
      if (route === 'sources' && key && action === 'sections' && method === 'POST') {
        return json(await archiveSourceSections(store,key,await input()));
      }
      if (route === 'sources' && key && action === 'prompt-drafts' && method === 'POST') {
        return json(await articlePromptDrafts(store,key,env,object(await input()),request.signal));
      }
      if (route === 'sources' && key && action === 'prompt-proposals' && method === 'POST') {
        return json(await stageArticlePromptProposals(store,key,await input()),201);
      }
      if (route === 'proposals' && key === 'batch' && !action && method === 'POST') {
        const body = await input();
        const ids = strings(body.ids,24,100);
        if (!ids.length || !['approve','reject'].includes(body.action)) throw new Problem(400,'请选择待审资料和操作。');
        const results = [];
        for (const proposalId of ids) {
          try {
            const result = await proposalAction(store,proposalId,body.action,{},prepareApprovedSection);
            if (body.action==='approve') await autoIndex(result.asset);
            results.push({id:proposalId,ok:true});
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            results.push({id:proposalId,ok:false,message:error.message});
          }
        }
        return json({results});
      }
      if (route === 'proposals' && key) {
        if (!action && method === 'GET') return json(await proposalDetail(store,key));
        if (action==='redo' && method==='POST') return json(await redoArticlePromptDrafts(store,key,env,await input(),request.signal));
        if (['preview','approve','reject'].includes(action) && method === 'POST') {
          const result=await proposalAction(store,key,action,action === 'reject' ? {} : await input(),prepareApprovedSection);
          if (action === 'approve') await autoIndex(result.asset);
          return json(result);
        }
      }
      if (route === 'settings' && !key && method === 'PATCH') return json(await saveSettings(store,await input()));
      if (route === 'tags' && !key && method === 'POST') return json(await tagsAction(store,await input()));
      if (route === 'index' && !key && method === 'POST') return json(await buildIndex(store,env));
      if (route === 'render' && !key && method === 'POST') {
        const data=await input();
        return json(renderTemplate(str(data.template,80000,'模板',{preserve:true}), object(data.values ?? {})));
      }
      if (route === 'compositions' && !key && method === 'POST') return json(await makeComposition(store,await input()),201);
      if (route === 'backup' && !key && method === 'GET') return json(await makeBackup(store));
      if (route === 'export' && !key && method === 'GET' && url.searchParams.get('format') === 'markdown') {
        return new Response(await exportMarkdown(store),{headers:{ ...defaultHeaders, 'Content-Type':'text/markdown; charset=utf-8',
          'Content-Disposition':'attachment; filename="promptspace.md"' }});
      }
      if (route === 'import' && !key && method === 'POST') {
        const data=await input();
        if (data.format === 'json') {
          const result=await restoreBackup(store,data.data,{replace:data.replace === true});
          await removeSeedExamples(store,{force:true});
          return json(result);
        }
        if (data.format === 'markdown') return json(await importMarkdown(store,str(data.data,2000000,'Markdown',{preserve:true})));
        throw new Problem(400,'请选择 JSON 或 Markdown 导入格式。');
      }
      throw new Problem(404,'找不到该接口。');
    } catch (error) {
      if (error instanceof Problem) return json({error:error.message},error.status);
      if (error?.name === 'ProviderError') return json({error:error.message},502);
      console.error('[PromptSpace]',error?.name,error?.code,defaults.PROMPTSPACE_DEBUG && !vaultKey ? error?.stack : '');
      return json({error:'工作区操作未完成，请重试。'},500);
    }
  };
}
