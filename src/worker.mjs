import assets from 'promptspace-static';
import { createApplication } from './app.mjs';
import { d1Adapter } from './store.mjs';
import { staticPath, staticResponse } from './static.mjs';
import { captureHosted, inspectHosted, inspectHostedStructure, fetchHostedImage, fetchHostedIcon } from './hosted-capture.mjs';
import { identifyMcpClient } from './mcp.mjs';
import { hostedReleaseStage } from './release-stage.mjs';
import { createCrawlEngine, withCrawlEngine } from './crawl-engine.mjs';

export default {
  async fetch(request, env, context) {
    const path = new URL(request.url).pathname;
    if (hostedReleaseStage<3 && (path==='/mcp' || path==='/mcp/client')) {
      return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
    }
    if (path.startsWith('/api/') || path==='/mcp' || path==='/mcp/client') {
      if (!env.DB) return Response.json({error:'站点数据库尚未连接。'},{status:503});
      const db=d1Adapter(env.DB);
      const direct=path==='/mcp/client';
      const credentials=direct ? await identifyMcpClient(db,request.headers) : null;
      if (direct && !credentials) return Response.json({error:'客户端授权无效。'},
        {status:401,headers:{'Cache-Control':'no-store','WWW-Authenticate':'Bearer'}});
      const account = credentials?.owner ?? (request.headers.get('oai-authenticated-user-email') ?
        request.headers.get('oai-authenticated-user-id') : null);
      const memberModels = account && env.PROMPTSPACE_AI_OWNER_ID === account ? env : {};
      const trusted = ['apinebula.ai',...(env.PROMPTSPACE_RELAY_HOSTS ?? '').split(',').map(host=>host.trim().toLowerCase())];
      const allowRelay = url => url.protocol === 'https:' && !url.port && trusted.includes(url.hostname);
      const crawlEngine = account ? createCrawlEngine(env,{hosted:true,downloadImage:fetchHostedImage}) : null;
      return createApplication({
        db, env:memberModels, hosted:true, publicDemo:true,releaseStage:hostedReleaseStage,
        capture:withCrawlEngine(captureHosted,crawlEngine),crawlEngine,cloudHosts:env.PROMPTSPACE_CRAWL_CLOUD_HOSTS,downloadImage:fetchHostedImage,
        inspect:inspectHosted,inspectStructure:inspectHostedStructure,downloadIcon:fetchHostedIcon,
        vaultKey:account ? env.PROMPTSPACE_MODEL_VAULT_KEY : undefined,
        relayShortcutOwner:env.PROMPTSPACE_RELAY_SHORTCUT_OWNER_ID,
        allowRelay,
        relayFetch:(input,options) => {
          if (!allowRelay(new URL(input))) throw new Error('中转域名未获授权');
          return fetch(input,{...options,redirect:'manual'});
        },
        identify:()=>account,
        describeIdentity:request=>{
          const value = request.headers.get('oai-authenticated-user-full-name');
          if (value) {
            try {
              if(request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8'){
                const name=decodeURIComponent(value).trim();
                if(name)return name;
              }
            }
            catch {}
          }
          return request.headers.get('oai-authenticated-user-email');
        },
        schedule:promise=>context.waitUntil(promise),
      })(request,credentials ?? (path==='/mcp'?'native-mcp':undefined));
    }
    if (!['GET','HEAD'].includes(request.method)) return new Response('Method not allowed',{status:405});
    const asset = staticPath(path);
    if (!asset || !Object.hasOwn(assets,asset)) return new Response('Not found',{status:404});
    return staticResponse(Uint8Array.from(atob(assets[asset]),character=>character.charCodeAt(0)),asset,request.method);
  }
};
