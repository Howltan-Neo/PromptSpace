import { createServer } from 'node:http';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { request as requestHTTPS } from 'node:https';
import { addAbortListener } from 'node:events';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { packageBrowserHelper } from '../tools/package-browser-helper.mjs';
import { packageLocalSetup } from '../tools/package-local-setup.mjs';
import { createApplication } from './app.mjs';
import { addresses, captureLocal, fetchImage, fetchLocalIcon, inspectCaptureStructure, inspectLocal } from './local-capture.mjs';
import { sqliteAdapter } from './store.mjs';
import { staticPath, staticResponse } from './static.mjs';
import { createCrawlEngine, withCrawlEngine } from './crawl-engine.mjs';

const root = fileURLToPath(new URL('..',import.meta.url));
const file = process.env.PROMPTSPACE_DB ?? resolve(root,'data','promptspace.sqlite');
if (file !== ':memory:') await mkdir(dirname(resolve(file)),{recursive:true});
const database = new DatabaseSync(file);
database.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
database.exec('CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY);');
const migrationDirectory = resolve(root,'drizzle');
for (const name of (await readdir(migrationDirectory)).filter(name=>name.endsWith('.sql')).sort()) {
  if (database.prepare('SELECT name FROM schema_migrations WHERE name=?').get(name)) continue;
  database.exec('BEGIN IMMEDIATE');
  try {
    database.exec(await readFile(resolve(migrationDirectory,name),'utf8'));
    database.prepare('INSERT INTO schema_migrations VALUES (?)').run(name);
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}
const port = Number(process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
async function localVaultKey() {
  if (process.env.PROMPTSPACE_MODEL_VAULT_KEY) return process.env.PROMPTSPACE_MODEL_VAULT_KEY;
  const generated = randomBytes(32).toString('hex');
  if (file === ':memory:') return generated;
  const path = resolve(root,'data','.model-vault-key');
  await mkdir(dirname(path),{recursive:true});
  try {
    await writeFile(path,generated,{flag:'wx',mode:0o600});
    return generated;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return (await readFile(path,'utf8')).trim();
  }
}

async function relayFetch(input,{method,headers,body,signal}) {
  const url = new URL(input);
  signal.throwIfAborted();
  let abortListener;
  let target;
  try {
    [target] = await Promise.race([addresses(url),new Promise((_,reject) => {
      abortListener = addAbortListener(signal,()=>reject(signal.reason));
    })]);
  } finally {
    abortListener?.[Symbol.dispose]();
  }
  signal.throwIfAborted();
  return new Promise((resolve,reject) => {
    const outgoing = requestHTTPS(url,{
      method, headers:{...headers,'Accept-Encoding':'identity'}, signal, agent:false, autoSelectFamily:false,
      lookup(_host,_options,callback) { callback(null,target.address,target.family); },
    }, incoming => {
      const status = incoming.statusCode;
      if (status < 200 || status >= 300 || status === 204 || status === 205) {
        incoming.destroy();
        resolve(new Response(null,{status}));
      } else resolve(new Response(Readable.toWeb(incoming),{status}));
    });
    outgoing.once('error',reject);
    outgoing.end(body);
  });
}

const crawlEnvironment = {...process.env};
if (!crawlEnvironment.PROMPTSPACE_CRAWL_URL && !crawlEnvironment.PROMPTSPACE_CRAWL_TOKEN && process.platform==='win32' && process.env.LOCALAPPDATA) {
  const setup = resolve(process.env.LOCALAPPDATA,'PromptSpace','Local');
  const read = file=>readFile(resolve(setup,file),'utf8').catch(()=> '');
  const [portText, credential] = await Promise.all([read('engine-port.txt'),read('engine.key')]);
  const enginePort = Number(portText.trim());
  if (Number.isInteger(enginePort) && enginePort>=1024 && enginePort<=65535 && /^[\da-f]{64}$/.test(credential.trim())) {
    crawlEnvironment.PROMPTSPACE_CRAWL_URL='http://127.0.0.1:'+enginePort;
    crawlEnvironment.PROMPTSPACE_CRAWL_TOKEN=credential.trim();
  }
}
const crawlEngine = createCrawlEngine(crawlEnvironment,{downloadImage:fetchImage});
const apply = createApplication({
  db:sqliteAdapter(database), identify:()=> 'local', env:process.env, capture:withCrawlEngine(captureLocal,crawlEngine),crawlEngine,
  cloudHosts:process.env.PROMPTSPACE_CRAWL_CLOUD_HOSTS,downloadImage:fetchImage,downloadIcon:fetchLocalIcon,inspect:inspectLocal,inspectStructure:inspectCaptureStructure,
  vaultKey:await localVaultKey(), relayFetch,
});
const validHosts = new Set(['127.0.0.1:'+port,'localhost:'+port,'[::1]:'+port]);

async function route(nodeRequest, nodeResponse) {
  const host = nodeRequest.headers.host;
  if (!validHosts.has(host)) return new Response('Invalid Host',{status:400});
  const url = new URL('http://'+host+(nodeRequest.url ?? '/'));
  const method = nodeRequest.method;
  if (url.pathname.startsWith('/api/')) {
    const controller = new AbortController();
    nodeResponse.once('close',()=>{if (!nodeResponse.writableEnded) controller.abort();});
    const options={method,headers:nodeRequest.headers,signal:controller.signal};
    if (!['GET','HEAD'].includes(method)) Object.assign(options,{body:Readable.toWeb(nodeRequest),duplex:'half'});
    return apply(new Request(url,options));
  }
  if (!['GET','HEAD'].includes(method)) return new Response('Method not allowed',{status:405});
  const path=staticPath(url.pathname);
  if (!path) return new Response('Not found',{status:404});
  try {
    const downloads = {'/browser-helper.zip':packageBrowserHelper,'/local-crawl4ai.zip':packageLocalSetup};
    const data=Object.hasOwn(downloads,path) ? await downloads[path]() : await readFile(resolve(root,'web',path.slice(1)));
    const response=staticResponse(data,path,method);
    response.headers.set('Cache-Control','no-store');
    return response;
  }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return new Response('Not found',{status:404});
    throw error;
  }
}

const server = createServer(async (req,res) => {
  try {
    const response = await route(req,res);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(res);
    else res.end();
  } catch (error) {
    if (process.env.PROMPTSPACE_DEBUG) console.error(error);
    if (!res.headersSent) res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8'});
    res.end('无法完成请求。');
  }
});
server.listen(port,'127.0.0.1',()=>console.log('PromptSpace → http://127.0.0.1:'+port));
