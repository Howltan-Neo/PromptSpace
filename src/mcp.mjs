import { audit, object, str, strings } from './domain.mjs';
import { hash, id as newId, now, Problem } from './store.mjs';
import { invokeTool, toolDefinitions } from './tool-registry.mjs';

const policyTable = 'mcp_grants';
const policyId = 'native';
const protocolVersion = '2026-07-28';
const supported = [protocolVersion,'2025-11-25','2025-06-18','2025-03-26'];
const exposed = () => toolDefinitions.filter(tool=>tool.external);
const rpc = (id, result) => ({jsonrpc:'2.0',id,result});
const errorReply = (id, code, message) => ({jsonrpc:'2.0',id,error:{code,message}});

function grantStatus(current) {
  if (!current) return null;
  const status = current.revokedAt ? 'revoked' : current.expiresAt && current.expiresAt<=now() ? 'expired' :
    current.lastErrorAt && current.lastErrorAt >= (current.lastSuccessAt || '') ?
    'error' : current.lastSuccessAt ? 'verified' : 'authorized';
  return {id:current.id,title:current.title,status,scopes:current.scopes,updatedAt:current.updatedAt,expiresAt:current.expiresAt ?? null,lastHandshakeAt:current.lastHandshakeAt ?? null,
    lastSuccessAt:current.lastSuccessAt ?? null,lastErrorAt:current.lastErrorAt ?? null};
}

function grantScopes(value,native) {
  const choices = exposed().filter(tool=>!native || tool.level===1);
  const scopes = value===undefined ? choices.filter(tool=>tool.level===1).map(tool=>tool.name) : strings(value,40,100);
  if (!scopes.length || scopes.some(name=>!choices.some(tool=>tool.name===name))) {
    throw new Problem(400,native?'Sites 原生连接只开放读取。草稿或管理工具可单独授权给指定客户端。':'请选择可授权的工具。');
  }
  return scopes;
}

async function tokenParts(clientId) {
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const token = 'psmcp.'+clientId+'.'+secret;
  return {token,tokenHash:await hash(token)};
}

export async function identifyMcpClient(db,headers) {
  const prefix = /^Bearer (psmcp\.([a-f0-9-]{36})\.[a-f0-9]{64})$/.exec(headers.get('authorization') || '');
  if (!prefix) return null;
  const [,token,clientId] = prefix;
  const row = await db.first("SELECT owner,data FROM mcp_grants WHERE id=? AND id<>'native'",[clientId]);
  if (!row) return null;
  const grant = JSON.parse(row.data);
  if (grant.revokedAt || !grant.expiresAt || grant.expiresAt<=now() || typeof grant.tokenHash!=='string') return null;
  const digest = await hash(token);
  let difference = grant.tokenHash.length ^ digest.length;
  for(let offset=0;offset<digest.length;offset++) difference |= digest.charCodeAt(offset) ^ grant.tokenHash.charCodeAt(offset);
  return difference===0 ? {owner:row.owner,clientId,revision:grant.revision} : null;
}

export async function mcpAccessRoute({store,hosted,key,action,method,input}) {
  if (!key && method==='GET') {
    const [grants,entries] = await Promise.all([store.all(policyTable),store.all('audit')]);
    return {mode:hosted?'native':'local',grant:grantStatus(grants.find(item=>item.id===policyId)),
      clients:grants.filter(item=>item.id!==policyId).map(grantStatus),
      tools:exposed().map(({name,title,description,level,risk})=>({name,title,description,level,risk,scope:name})),
      calls:entries.filter(entry=>entry.action==='mcp.call' && !entry.imported).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,30)
        .map(({id,subject,details,createdAt})=>({id,tool:subject,status:details.status,clientId:details.clientId,createdAt}))};
  }
  if (!hosted) throw new Problem(409,'外部 AI 连接需要发布到 Sites。');
  if (key==='clients' && !action && method==='POST') {
    const title = str(input.title,120,'客户端名称',{required:true});
    const scopes = grantScopes(input.scopes,false);
    const ttl = input.days ?? 30;
    if (![7,30,90].includes(ttl)) throw new Problem(400,'请选择有效期。');
    const clientId = newId();
    const {token,tokenHash} = await tokenParts(clientId);
    return store.mutate(async()=>{
      const clients = await store.all(policyTable);
      if (clients.filter(item=>item.id!==policyId && !item.revokedAt && item.expiresAt>now()).length>=20) {
        throw new Problem(409,'当前最多可以启用 20 个客户端。');
      }
      const grant = {id:clientId,title,scopes,revision:1,tokenHash,updatedAt:now(),expiresAt:new Date(Date.now()+ttl*86400000).toISOString()};
      return {value:{client:grantStatus(grant),token},ops:[store.put(policyTable,grant,true),audit(store,'mcp.client.authorize',clientId,{scopes})]};
    });
  }
  if (key==='clients' && action && ['PATCH','DELETE'].includes(method)) {
    if (!/^[a-f0-9-]{36}$/.test(action)) throw new Problem(404,'找不到该客户端。');
    const rotation = method==='PATCH' && input.rotate===true ? await tokenParts(action) : null;
    return store.mutate(async()=>{
      const current = await store.get(policyTable,action);
      if (!current) throw new Problem(404,'找不到该客户端。');
      const grant = {...current,updatedAt:now(),revision:current.revision+1};
      if (method==='DELETE') {
        grant.revokedAt=now();
        delete grant.tokenHash;
      } else {
        if (current.revokedAt) throw new Problem(409,'此客户端已撤销。');
        if (input.scopes!==undefined) grant.scopes=grantScopes(input.scopes,false);
        if (rotation) {
          grant.tokenHash=rotation.tokenHash;
          grant.expiresAt=new Date(Date.now()+30*86400000).toISOString();
        }
        delete grant.lastSuccessAt;
        delete grant.lastErrorAt;
        delete grant.lastHandshakeAt;
      }
      return {value:{client:grantStatus(grant),...(rotation?{token:rotation.token}:{})},
        ops:[store.put(policyTable,grant),audit(store,method==='DELETE'?'mcp.client.revoke':'mcp.client.edit',action,{scopes:grant.scopes})]};
    });
  }
  if (!key && method==='PATCH') {
    const scopes = grantScopes(input.scopes,true);
    return store.mutate(async()=>{
      const current = await store.get(policyTable,policyId);
      const time = now();
      const same = current && !current.revokedAt && JSON.stringify([...current.scopes].sort())===JSON.stringify([...scopes].sort());
      if (same) return {value:{grant:grantStatus(current)}};
      const grant = {id:policyId,scopes,updatedAt:time,revision:(current?.revision ?? 0)+1};
      return {value:{grant:grantStatus(grant)},ops:[store.put(policyTable,grant),audit(store,'mcp.authorize',policyId,{scopes})]};
    });
  }
  if (!key && method==='DELETE') {
    return store.mutate(async()=>{
      const current = await store.get(policyTable,policyId);
      if (!current || current.revokedAt) return {value:{grant:grantStatus(current)}};
      const grant = {...current,scopes:[],updatedAt:now(),revokedAt:now(),revision:current.revision+1};
      return {value:{grant:grantStatus(grant)},ops:[store.put(policyTable,grant),audit(store,'mcp.revoke',policyId)]};
    });
  }
  if (key==='test' && method==='POST') {
    const grant = grantStatus(await store.get(policyTable,policyId));
    return {outcome:grant?.status==='verified'?'verified':'requires-client',grant};
  }
  throw new Problem(404,'找不到连接操作。');
}

async function verifyGrant(store, credentials, tool) {
  const grant = await store.get(policyTable,credentials?.clientId ?? policyId);
  if (!grant || grant.revokedAt || (credentials && (credentials.revision!==grant.revision || grant.expiresAt<=now())) ||
    (tool && !grant.scopes.includes(tool))) throw new Problem(403,'当前客户端未授权此工具。');
  return grant;
}

async function recordHandshake(store,credentials) {
  if (!store) return;
  await store.mutate(async()=>{
    const current = await store.get(policyTable,credentials?.clientId ?? policyId);
    if (!current || current.revokedAt || current.lastHandshakeAt) return {};
    return {ops:[store.put(policyTable,{...current,lastHandshakeAt:now()})]};
  });
}

async function reserveCall(store, credentials, tool) {
  return store.mutate(async()=>{
    const grant = await verifyGrant(store,credentials,tool);
    const current = Date.now();
    const calls = (grant.calls ?? []).filter(time=>current-time<60000);
    if (calls.length>=20) throw new Problem(429,'当前连接请求过多，稍后重试。');
    return {value:grant,ops:[store.put(policyTable,{...grant,calls:[...calls,current]})]};
  });
}

async function recordCall(store,grant,tool,status) {
  return store.mutate(async()=>{
    const current = await store.get(policyTable,grant.id);
    if (!current || current.revokedAt || current.revision!==grant.revision || (current.expiresAt && current.expiresAt<=now())) {
      throw new Problem(403,'连接授权已变化。');
    }
    const stamp = status==='success' ? {lastSuccessAt:now(),lastHandshakeAt:current.lastHandshakeAt ?? now()} : {lastErrorAt:now()};
    return {ops:[store.put(policyTable,{...current,...stamp}),audit(store,'mcp.call',tool,{status,clientId:grant.id})]};
  });
}

export async function nativeMcp({store,credentials,body,env,signal,capture,inspect,schedule,origin}) {
  const id = typeof body?.id==='string' || typeof body?.id==='number' ? body.id : null;
  if (!body || Array.isArray(body) || body.jsonrpc!=='2.0' || typeof body.method!=='string') {
    return errorReply(id,-32600,'无效的 JSON-RPC 请求。');
  }
  if (body.method==='server/discover' || body.method==='initialize') {
    await recordHandshake(store,credentials);
    if (body.method==='server/discover') return rpc(id,{supportedVersions:[protocolVersion],capabilities:{tools:{}}});
    const preferred = body.params?.protocolVersion;
    return rpc(id,{protocolVersion:supported.includes(preferred)?preferred:protocolVersion,
      capabilities:{tools:{}},serverInfo:{name:'PromptSpace',version:'2.0.0'}});
  }
  if (id===null && body.method==='notifications/initialized') return null;
  if (body.method==='ping') return rpc(id,{});
  if (body.method==='tools/list') {
    const grant = credentials && await verifyGrant(store,credentials);
    const tools = exposed().filter(tool=>grant ? grant.scopes.includes(tool.name) : tool.level===1);
    return rpc(id,{tools:tools.map(({name,title,description,inputSchema,level})=>({
    name,title,description,inputSchema,annotations:{readOnlyHint:level===1,destructiveHint:false,openWorldHint:name==='submit_url'},
    }))});
  }
  if (body.method!=='tools/call') return errorReply(id,-32601,'找不到该方法。');
  if (!store) return errorReply(id,-32001,'请用已登录的 PromptSpace 账户连接。');
  const {name,args} = {name:body.params?.name,args:body.params?.arguments ?? {}};
  if (!exposed().some(tool=>tool.name===name)) return errorReply(id,-32602,'找不到可用工具。');
  if (id===null) return null;
  let grant;
  try {
    if (!credentials && exposed().find(tool=>tool.name===name)?.level!==1) throw new Problem(403,'此工具需要独立客户端授权。');
    object(args);
    grant = await reserveCall(store,credentials,name);
    const result = await invokeTool({store,env,name,args,signal,capture,inspect,schedule,client:Boolean(credentials)});
    await recordCall(store,grant,name,'success');
    const links = (result.links ?? []).filter(link=>typeof link.href==='string'&&link.href.startsWith('#'))
      .map(link=>({...link,href:new URL(link.href,origin).href}));
    return rpc(id,{content:[{type:'text',text:result.text}],structuredContent:{...result,links}});
  } catch (error) {
    if (grant) await recordCall(store,grant,name,'failed').catch(()=>{});
    return rpc(id,{content:[{type:'text',text:error instanceof Problem?error.message:'工具运行未完成。'}],isError:true});
  }
}
