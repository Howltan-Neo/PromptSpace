import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '../src/app.mjs';
import { routeCloudCapture } from '../src/crawl-cloud.mjs';
import { sqliteAdapter } from '../src/store.mjs';

test('Cloud credentials persist encrypted and all paid tools remain budgeted and scoped',async t=>{
  const sql = new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  const dir = new URL('../drizzle/',import.meta.url);
  for (const name of readdirSync(dir).filter(name=>name.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL(name,dir),'utf8'));
  const db = sqliteAdapter(sql);
  const token = 'crawl4ai-fixture-only-secret';
  const calls = [];
  const connect = ()=>createApplication({db,vaultKey:'ab'.repeat(32),identify:request=>request.headers.get('workspace'),
    cloudFetch:async (url,options)=>{
      calls.push({url,options});
      const path = new URL(url).pathname;
      if (path.endsWith('/balance')) return Response.json({balance:22});
      return Response.json({tool:'scrape',data:{markdown:'Example'},usage:{credits:0.1}},
        {headers:{'x-c4-request-id':'req_fixture'}});
    }});
  let app = connect();
  const workspace = async (method='GET',body)=>{
    const path = method==='GET' ? 'state' : 'settings';
    const response = await app(new Request('https://local.example/api/'+path,{method,
      headers:{workspace:'alice','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}));
    assert.equal(response.status,200);
    return response.json();
  };
  const call = async (path='',method='GET',body,owner='alice')=>{
    const response = await app(new Request('https://local.example/api/capture-cloud'+path,{method,
      headers:{workspace:owner,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}));
    return {status:response.status,body:await response.json()};
  };
  assert.equal((await call('','PATCH',{apiKey:token})).body.mask,'••••••••');
  const row = sql.prepare('SELECT iv,ciphertext FROM model_connections').get();
  assert.ok(row.iv && row.ciphertext);
  assert.ok(!JSON.stringify(row).includes(token));
  app = connect();
  assert.equal((await call()).body.configured,true);
  assert.equal((await call('','GET',null,'bob')).body.configured,false);
  assert.equal((await call('/test','POST',{},'bob')).status,409);
  assert.equal((await call('/test','POST',{})).body.balance,22);
  const args = {tool:'scrape',input:'https://example.com/',confirmCredits:true};
  assert.equal((await call('/tool','POST',args)).status,429);
  assert.equal((await call('/options','PATCH',{mode:'local',cloudFallback:false,monthlyCredits:6,taskCredits:2})).status,200);
  assert.equal((await call('/tool','POST',{...args,confirmCredits:false})).status,400);
  assert.equal((await call('/tool','POST',{...args,input:'https://example.com/?token=private'})).status,422);
  assert.equal((await call('/tool','POST',{...args,tool:'buy-credits'})).status,400);
  assert.equal((await call('/tool','POST',args)).body.credits,0.1);
  const status = await call();
  assert.equal(status.body.usage.credits,0.1);
  assert.equal(status.body.lastTest.ok,true);
  assert.ok(!JSON.stringify(status).includes(token));
  assert.equal((await workspace('PATCH',{allowAI:true})).allowAI,true);
  const state = await workspace();
  assert.equal(state.settings.id,'workspace');
  assert.equal(state.settings.allowAI,true);
  assert.ok(!Object.hasOwn(state.settings,'receipt'));
  await workspace('PATCH',{allowAI:false});
  assert.equal((await workspace()).settings.allowAI,false);
  assert.equal(calls.length,2);
  assert.ok(calls.every(call=>call.options.redirect==='manual' && call.options.headers.Authorization==='Bearer '+token));
  assert.equal((await call('','DELETE')).body.configured,false);
  assert.equal((await call('/test','POST',{})).status,409);
});

test('local routes spend no Cloud credits without permission and stop on restrictions',async ()=>{
  const calls = [];
  const local = async url=>{
    calls.push('local');
    if (url.includes('blocked')) throw Error('HTTP 403');
    if (url.includes('failure')) throw Error('正文渲染失败');
    return {text:'local'};
  };
  const cloud = {capture:async()=>{calls.push('cloud');return {text:'cloud'};}};
  await assert.rejects(()=>routeCloudCapture(local,cloud,{mode:'local'})('https://example.com/failure'),/渲染失败/);
  await assert.rejects(()=>routeCloudCapture(local,cloud,{mode:'smart',cloudFallback:true})('https://example.com/blocked'),/403/);
  assert.equal((await routeCloudCapture(local,cloud,{mode:'smart',cloudFallback:true})('https://example.com/failure')).text,'cloud');
  assert.equal((await routeCloudCapture(local,cloud,{mode:'local'})('https://example.com/',{mode:'cloud'})).text,'cloud');
  assert.deepEqual(calls,['local','local','local','cloud','cloud']);
});
