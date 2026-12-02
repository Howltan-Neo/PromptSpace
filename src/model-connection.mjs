import { Problem, hash, id, now } from './store.mjs';
import { audit, object, str } from './domain.mjs';

const presets = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  apinebula: 'https://apinebula.ai/v1',
};
export function modelTarget(type, address, allowRelay) {
  if (type === 'relay') {
    const url = relayAddress(address);
    if (allowRelay && !allowRelay(new URL(url))) throw new Problem(400,'此中转域名需要站点管理员授权。');
    return url;
  }
  if (!Object.hasOwn(presets,type)) throw new Problem(400,'请选择模型供应商。');
  return presets[type];
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = bytes => {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
};
const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
const emptyConnections = () => ({activeId:null,profiles:[]});
const sameConfiguration = (left,right) =>
  ['type','baseUrl','model','embeddingModel','apiKey'].every(field=>left[field]===right[field]);

export function relayAddress(value) {
  let url;
  try { url = new URL(value); } catch { throw new Problem(400,'请输入有效的中转站 Base URL。'); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(url.hostname) ||
      /\.(?:local|localhost|internal|lan|home|test|example|invalid|onion)$/.test(url.hostname)) {
    throw new Problem(400,'中转站需要公网 HTTPS 域名，且地址不能带账号、查询参数或自定义端口。');
  }
  if (/\/(?:chat\/completions|embeddings)\/?$/i.test(url.pathname)) {
    throw new Problem(400,'请填写 Base URL，例如 https://relay.example.com/v1，无需填写具体接口路径。');
  }
  return url.origin + url.pathname.replace(/\/+$/,'');
}

export function createModelVault(db, owner, master, allowRelay = () => true) {
  const ready = typeof master === 'string' && /^[a-f0-9]{64}$/i.test(master);
  const authenticatedData = encoder.encode('promptspace:model:v1:' + owner);
  const importKey = () => crypto.subtle.importKey('raw', Uint8Array.from(master.match(/../g), pair => Number.parseInt(pair,16)),
    'AES-GCM', false, ['encrypt','decrypt']);

  async function readAll() {
    if (!ready) return emptyConnections();
    const row = await db.first('SELECT iv,ciphertext FROM model_connections WHERE owner=?',[owner]);
    if (!row) return emptyConnections();
    try {
      const bytes = await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(row.iv),additionalData:authenticatedData},
        await importKey(), decode(row.ciphertext));
      const saved = JSON.parse(decoder.decode(bytes));
      if (Array.isArray(saved.profiles)) return saved;
      if (saved.apiKey) return {activeId:'legacy',profiles:[{...saved,id:'legacy'}]};
      throw new Error('Missing encrypted model profile');
    } catch {
      throw new Problem(409,'已保存的模型连接无法读取。请重新填写 API Key，或清除连接记录。');
    }
  }

  function assertReady() {
    if (!ready) throw new Problem(503,'站点的密钥加密存储尚未启用。');
  }

  function findProfile(saved, profileId) {
    return saved.profiles.find(profile=>profile.id===(profileId ?? saved.activeId)) ?? null;
  }

  async function read(profileId) {
    return findProfile(await readAll(),profileId);
  }

  async function snapshot() {
    const saved = await readAll();
    return {
      profile:findProfile(saved),
      connections:saved.profiles.map(profile=>describe(profile,profile.id===saved.activeId)),
    };
  }

  async function write(saved) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:authenticatedData},
      await importKey(),encoder.encode(JSON.stringify(saved)));
    return [
      'INSERT INTO model_connections(owner,iv,ciphertext) VALUES (?,?,?) ON CONFLICT(owner) DO UPDATE SET iv=excluded.iv,ciphertext=excluded.ciphertext',
      [owner,encode(iv),encode(new Uint8Array(bytes))],
    ];
  }

  async function save(store, input) {
    assertReady();
    object(input);
    const type = input.type;
    const baseUrl = modelTarget(type,type==='relay' ? str(input.baseUrl,512,'Base URL') : '',allowRelay);
    const model = str(input.model,120,'文本模型',{required:true});
    const embeddingModel = type === 'deepseek' ? '' : str(input.embeddingModel,120,'Embedding 模型');
    const suppliedKey = str(input.apiKey,1024,'API Key');
    const previousId = input.profileId === undefined ? undefined : str(input.profileId,100,'连接记录');
    if (suppliedKey && !/^[\x21-\x7e]+$/.test(suppliedKey)) throw new Problem(400,'API Key 含有无效字符。');
    return store.mutate(async () => {
      let saved;
      try { saved = await readAll(); }
      catch (error) {
        if (!(error instanceof Problem) || !suppliedKey || previousId) throw error;
        saved = emptyConnections();
      }
      const previous = findProfile(saved,previousId);
      if (previousId && !previous) throw new Problem(404,'找不到这条连接记录。');
      const key = suppliedKey || (previous?.baseUrl === baseUrl && previous.type === type ? previous.apiKey : '');
      if (!key) throw new Problem(400,'首次配置或切换供应商、地址时，请填写对应的 API Key。');
      const fields = {type,baseUrl,model,embeddingModel,apiKey:key};
      const editing = Boolean(previousId);
      const existing = editing ? previous : saved.profiles.find(profile=>sameConfiguration(profile,fields));
      const unchanged = existing && sameConfiguration(existing,fields);
      const profile = unchanged ? existing : {...fields,id:existing?.id ?? id(),savedAt:now()};
      const value = describe(profile,true);
      const paused = await pauseProcessing(store);
      if (unchanged && saved.activeId === profile.id) return {value,ops:paused};
      const profiles = unchanged ? saved.profiles : editing
        ? saved.profiles.map(item=>item.id===profile.id ? profile : item)
        : [profile,...saved.profiles];
      return {value,ops:[await write({activeId:profile.id,profiles}),...paused]};
    });
  }

  async function activate(store, profileId) {
    assertReady();
    return store.mutate(async () => {
      const saved = await readAll();
      const profile = findProfile(saved,profileId);
      if (!profile) throw new Problem(404,'找不到这条连接记录。');
      if (profile.type === 'relay' && !allowRelay(new URL(profile.baseUrl))) {
        throw new Problem(400,'站点尚未授权该中转域名。');
      }
      const value = describe(profile,true);
      if (saved.activeId === profile.id) return {value};
      return {value,ops:[await write({...saved,activeId:profile.id}), ...await pauseProcessing(store)]};
    });
  }

  async function recordTest(store, testedProfile, testStatus, testMessage) {
    return store.mutate(async () => {
      const saved = await readAll();
      const profileId = testedProfile.id;
      const profile = findProfile(saved,profileId);
      if (!profile || profile.savedAt !== testedProfile.savedAt || !sameConfiguration(profile,testedProfile)) {
        throw new Problem(409,'连接在测试期间已修改或删除。请刷新后重新测试。');
      }
      const updated = {...profile,testStatus,testMessage,testedAt:now()};
      const next = {...saved,profiles:saved.profiles.map(item=>item.id===profileId ? updated : item)};
      return {value:describe(updated,saved.activeId===profileId),ops:[await write(next)]};
    });
  }

  async function clear(store, profileId) {
    assertReady();
    return store.mutate(async () => {
      const removeAll = ['DELETE FROM model_connections WHERE owner=?',[owner]];
      if (!profileId) return {ops:[removeAll,...await pauseProcessing(store)]};
      const saved = await readAll();
      if (!findProfile(saved,profileId)) throw new Problem(404,'找不到这条连接记录。');
      const wasActive = saved.activeId===profileId;
      const next = {activeId:wasActive ? null : saved.activeId,profiles:saved.profiles.filter(profile=>profile.id!==profileId)};
      return {ops:[next.profiles.length ? await write(next) : removeAll,...(wasActive ? await pauseProcessing(store) : [])]};
    });
  }

  return {ready,read,snapshot,save,activate,recordTest,clear};
}

async function pauseProcessing(store) {
  const settings = await store.get('settings','workspace');
  return settings?.allowAI ? [store.put('settings',{...settings,allowAI:false})] : [];
}

export function describe(profile, active = true) {
  if (!profile) return null;
  const {id,type,baseUrl,model,embeddingModel,savedAt=null,testedAt=null,testStatus='untested',testMessage=''} = profile;
  return {id,type,baseUrl,model,embeddingModel,hasKey:true,savedAt,testedAt,testStatus,testMessage,active};
}

export function createCaptureVault(db,owner,master) {
  const ready = typeof master==='string' && /^[a-f0-9]{64}$/i.test(master);
  const key = 'promptspace:crawl-cloud:v1:'+owner;
  const parameters = iv=>({name:'AES-GCM',iv,additionalData:encoder.encode(key)});
  const loadKey = ()=>crypto.subtle.importKey('raw',Uint8Array.from(master.match(/../g),pair=>parseInt(pair,16)),
    'AES-GCM',false,['encrypt','decrypt']);
  async function read() {
    if (!ready) return null;
    const row = await db.first('SELECT iv,ciphertext FROM model_connections WHERE owner=?',[key]);
    if (!row) return null;
    try {
      const bytes = await crypto.subtle.decrypt(parameters(decode(row.iv)),await loadKey(),decode(row.ciphertext));
      return JSON.parse(decoder.decode(bytes));
    } catch { throw new Problem(409,'无法读取已保存的 Crawl4AI 密钥，请重新配置。'); }
  }
  const view = profile=>({ready,configured:Boolean(profile),enabled:profile?.enabled===true,
    mask:profile ? '••••••••' : '',changedAt:profile?.changedAt ?? null});
  function assertReady() {
    if (!ready) throw new Problem(503,'站点的密钥加密存储尚未启用。');
  }
  return {read,async status(){return view(await read());},
    async save(store,input) {
      assertReady();
      const supplied = str(object(input).apiKey,512,'Crawl4AI API Key');
      if (supplied && !/^[\x21-\x7e]{12,512}$/.test(supplied)) throw new Problem(400,'Crawl4AI API Key 格式无效。');
      return store.mutate(async()=>{
        const prior = await read().catch(error=>{if (!supplied) throw error;return null;});
        const apiKey = supplied || prior?.apiKey;
        if (!apiKey) throw new Problem(400,'请填写 Crawl4AI API Key。');
        const enabled = typeof input.enabled==='boolean' ? input.enabled : prior?.enabled ?? true;
        const profile = {apiKey,enabled,version:id(),changedAt:now()};
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const encrypted = await crypto.subtle.encrypt(parameters(iv),await loadKey(),encoder.encode(JSON.stringify(profile)));
        const upsert = ['INSERT INTO model_connections(owner,iv,ciphertext) VALUES (?,?,?) ON CONFLICT(owner) DO UPDATE SET iv=excluded.iv,ciphertext=excluded.ciphertext',
          [key,encode(iv),encode(new Uint8Array(encrypted))]];
        return {value:view(profile),ops:[upsert,store.remove('settings','capture-cloud-test'),audit(store,'capture.cloud.save','crawl4ai')]};
      });
    },
    async clear(store) {
      assertReady();
      return store.mutate(async()=>({value:view(null),ops:[
        ['DELETE FROM model_connections WHERE owner=?',[key]],store.remove('settings','capture-cloud-test'),audit(store,'capture.cloud.clear','crawl4ai'),
      ]}));
    },
  };
}

export async function modelEnvironment(env, profile, relayFetch) {
  if (!profile) return env;
  const {baseUrl,apiKey,model,embeddingModel,type} = profile;
  return {
    AI_BASE_URL:baseUrl, AI_API_KEY:apiKey, AI_MODEL:model,
    AI_PROVIDER:type,
    EMBEDDING_BASE_URL:baseUrl, EMBEDDING_API_KEY:embeddingModel ? apiKey : undefined,
    EMBEDDING_MODEL:embeddingModel, AI_TIMEOUT_MS:env.AI_TIMEOUT_MS,
    manualModel:true,
    embeddingIndexKey:embeddingModel ? 'connection:' + await hash(JSON.stringify([baseUrl,embeddingModel])) : '',
    modelFetch:type === 'relay' ? relayFetch ?? (() => { throw new Error('中转站网络未启用'); }) : undefined,
  };
}
