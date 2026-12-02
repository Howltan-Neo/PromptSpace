import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApplication } from '../src/app.mjs';
import { createModelVault, relayAddress } from '../src/model-connection.mjs';
import { sqliteAdapter } from '../src/store.mjs';

test('model connections are encrypted, owner-bound, replaceable and absent from backup', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for (const migration of ['0000_workspace','0001_model_connections','0002_saved_links','0003_studio']) {
    db.exec(readFileSync(new URL('../drizzle/'+migration+'.sql',import.meta.url),'utf8'));
  }
  const key = 'a'.repeat(64);
  const adapter = sqliteAdapter(db);
  const calls = [];
  let pendingProbe;
  const app = createApplication({
    db:adapter, identify:request=>request.headers.get('x-test-owner'), vaultKey:key, publicDemo:true,
    allowRelay:url=>url.hostname==='relay.example.com',
    relayFetch:async (url,options) => {
      if (url.endsWith('/models')) {
        assert.equal(options.method,'GET');
        assert.equal(options.redirect,'manual');
        assert.equal(options.headers.Authorization,'Bearer fake-unit-test-one');
        return Response.json({data:[{id:'alias-1'},{id:'embedding-v1'},{id:'alias-1'},{id:'<unsafe>'}]});
      }
      const {model} = JSON.parse(options.body);
      calls.push([url,options.headers.Authorization,model]);
      if (pendingProbe) {
        pendingProbe.started();
        await pendingProbe.resume;
      }
      if (model==='bad-alias') return Response.json({error:'private upstream diagnostics'},{status:401});
      return Response.json({choices:[{message:{content:'OK'}}]});
    },
  });
  async function call(path,method='GET',input,owner='alice') {
    const request = new Request('http://localhost/api/'+path,{
      method,headers:{'Content-Type':'application/json',...(owner ? {'x-test-owner':owner} : {})},
      body:input ? JSON.stringify(input) : undefined,
    });
    const response = await app(request);
    return [response.status,await response.json()];
  }
  await call('settings','PATCH',{allowAI:true});
  const profile = {type:'relay',baseUrl:'https://relay.example.com/v1',model:'alias-1',apiKey:'fake-unit-test-one'};
  assert.deepEqual(await call('model-connection/discover','POST',profile),[200,{models:['alias-1','embedding-v1']}]);
  assert.equal((await call('state'))[1].modelConnection,null);
  assert.equal((await call('model-connection/discover','POST',{...profile,baseUrl:'https://blocked.example.com/v1'}))[0],400);
  assert.equal((await call('model-connection/discover','POST',profile,''))[0],401);
  const [firstStatus,first] = await call('model-connection','PATCH',profile);
  assert.equal(firstStatus,200);
  assert.equal((await call('state'))[1].settings.allowAI,false);
  assert.equal((await call('state'))[1].modelConnection.hasKey,true);
  assert.equal((await call('state','GET',undefined,'bob'))[1].modelConnection,null);
  assert.equal((await call('model-connection','PATCH',profile,''))[0],401);
  assert.equal((await call('model-connection','PATCH',{...profile,baseUrl:'https://different.provider.com/v1'}))[0],400);
  const row = db.prepare('SELECT iv,ciphertext FROM model_connections WHERE owner=?').get('alice');
  assert.ok(!JSON.stringify(row).includes(profile.apiKey));
  assert.ok(!JSON.stringify(await call('backup')).includes('model_connections'));
  assert.ok(!JSON.stringify(await call('state')).includes(profile.apiKey));
  db.prepare('INSERT INTO model_connections(owner,iv,ciphertext) VALUES(?,?,?)').run('bob',row.iv,row.ciphertext);
  await assert.rejects(()=>createModelVault(adapter,'bob',key).read(), /无法读取/);
  const [,second] = await call('model-connection','PATCH',{...profile,apiKey:'',model:'alias-2'});
  assert.ok(second.id !== first.id);
  assert.equal(second.testStatus,'untested');
  assert.equal((await call('model-connection/test','POST',{}))[0],200);
  assert.deepEqual(calls.at(-1),['https://relay.example.com/v1/chat/completions','Bearer fake-unit-test-one','alias-2']);
  const [,bad] = await call('model-connection','PATCH',{...profile,profileId:'',model:'bad-alias'});
  const [badStatus,badTest] = await call('model-connection/test','POST',{id:bad.id});
  assert.equal(badStatus,502);
  assert.match(badTest.error,/HTTP 401/);
  assert.ok(!JSON.stringify(badTest).includes('private upstream'));
  const [,afterTests] = await call('state');
  assert.deepEqual(afterTests.modelConnections.map(c=>[c.id,c.testStatus,c.active]),[
    [bad.id,'failed',true],[second.id,'success',false],[first.id,'untested',false],
  ]);
  assert.ok(afterTests.modelConnections[0].testedAt);
  assert.equal((await call('model-connection/activate','POST',{id:second.id},'carol'))[0],404);
  assert.equal((await call('model-connection/test','POST',{id:second.id},'carol'))[0],404);
  assert.equal((await call('model-connection/activate','POST',{id:second.id}))[0],200);
  assert.equal((await call('state'))[1].modelConnection.id,second.id);
  assert.equal((await call('model-connection/'+bad.id,'DELETE'))[0],200);
  assert.equal((await call('state'))[1].modelConnections.find(c=>c.id===bad.id),undefined);
  assert.equal((await call('model-connection','PATCH',{...profile,apiKey:'fake-unit-test-two'}))[0],200);
  await call('model-connection/test','POST',{});
  assert.equal(calls.at(-1)[1],'Bearer fake-unit-test-two');
  const connectionBeforeEdit = (await call('state'))[1].modelConnection;
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  pendingProbe = {started:started.resolve,resume:resume.promise};
  const oldTest = call('model-connection/test','POST',{id:connectionBeforeEdit.id});
  await started.promise;
  try {
    const [editStatus,edited] = await call('model-connection','PATCH',{
      ...profile,profileId:connectionBeforeEdit.id,apiKey:'fake-unit-test-rotated',
    });
    assert.equal(editStatus,200);
    assert.equal(edited.id,connectionBeforeEdit.id);
    assert.equal(edited.testStatus,'untested');
    assert.equal(edited.testedAt,null);
    assert.equal((await call('state'))[1].modelConnections.length,3);
    const {profile:stored} = await createModelVault(adapter,'alice',key).snapshot();
    assert.equal(stored.apiKey,'fake-unit-test-rotated');
  } finally {
    pendingProbe = undefined;
    resume.resolve();
  }
  assert.equal((await oldTest)[0],409);
  assert.equal((await call('state'))[1].modelConnection.testStatus,'untested');
  assert.equal((await call('model-connection/test','POST',{}))[0],200);
  assert.equal(calls.at(-1)[1],'Bearer fake-unit-test-rotated');
  assert.equal((await call('model-connection','PATCH',{type:'deepseek',model:'any-deepseek',apiKey:''}))[0],400);
  const [changed, deepseek] = await call('model-connection','PATCH',{type:'deepseek',model:'any-deepseek',apiKey:'fake-deepseek',embeddingModel:'ignored'});
  assert.equal(changed,200);
  assert.equal(deepseek.baseUrl,'https://api.deepseek.com');
  assert.equal(deepseek.embeddingModel,'');
  const [nebulaStatus, nebula] = await call('model-connection','PATCH',{type:'apinebula',model:'relay-model',apiKey:'fake-nebula'});
  assert.equal(nebulaStatus,200);
  assert.equal(nebula.baseUrl,'https://apinebula.ai/v1');
  await call('settings','PATCH',{allowAI:true});
  await call('model-connection','DELETE');
  assert.equal((await call('state'))[1].modelConnection,null);
  assert.equal((await call('state'))[1].settings.allowAI,false);
  assert.deepEqual((await call('state'))[1].modelConnections,[]);
});

test('legacy encrypted active profile remains reusable after connection history is introduced',async t=>{
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(readFileSync(new URL('../drizzle/0001_model_connections.sql',import.meta.url),'utf8'));
  const master='b'.repeat(64);
  const owner='legacy-user';
  const previous={type:'openai',baseUrl:'https://api.openai.com/v1',model:'saved-model',embeddingModel:'',apiKey:'test-legacy'};
  const encoder=new TextEncoder();
  const iv=new Uint8Array(12);
  const key=await crypto.subtle.importKey('raw',Buffer.from(master,'hex'),'AES-GCM',false,['encrypt']);
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('promptspace:model:v1:'+owner)},
    key,encoder.encode(JSON.stringify(previous)));
  db.prepare('INSERT INTO model_connections(owner,iv,ciphertext) VALUES(?,?,?)')
    .run(owner,Buffer.from(iv).toString('base64'),Buffer.from(encrypted).toString('base64'));
  const vault=createModelVault(sqliteAdapter(db),owner,master);
  const {profile,connections}=await vault.snapshot();
  assert.equal(profile.apiKey,previous.apiKey);
  assert.equal(connections[0].model,previous.model);
  assert.equal(connections[0].testStatus,'untested');
  assert.equal(connections[0].savedAt,null);
  assert.ok(!Object.hasOwn(connections[0],'apiKey'));
});

test('relay configuration rejects credentials, non-public hostnames, plain HTTP and full completion URLs', () => {
  for(const url of ['http://relay.example.com/v1','https://127.0.0.1/v1','https://example.local/v1',
    'https://user:pass@relay.example.com/v1','https://relay.example.com:9443/v1','https://relay.example.com/v1?token=demo',
    'https://relay.example.com/v1/chat/completions']) {
    assert.throws(()=>relayAddress(url),error=>error.status===400);
  }
  assert.equal(relayAddress('https://relay.example.com/openai/v1/'),'https://relay.example.com/openai/v1');
});
