import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

test('hosted sessions identify the same signed-in account across devices and isolate visitors', async t => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../src/worker.mjs', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    plugins: [{
      name: 'empty-static-assets',
      setup(builder) {
        builder.onResolve({filter:/^promptspace-static$/}, () => ({path:'assets',namespace:'test'}));
        builder.onLoad({filter:/.*/,namespace:'test'}, () => ({contents:'export default {}',loader:'js'}));
      },
    }],
  });
  const url = 'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64');
  const worker = (await import(url)).default;
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  for(const migration of ['0000_workspace','0002_saved_links','0003_studio']){
    database.exec(readFileSync(new URL('../drizzle/'+migration+'.sql',import.meta.url),'utf8'));
  }
  const environment = { DB: {
    prepare(sql) {
      const statement = database.prepare(sql);
      return { bind: (...args) => ({
        all: () => ({results:statement.all(...args)}),
        first: () => statement.get(...args),
        run: () => statement.run(...args),
      }) };
    },
    batch(statements) {
      return statements.map(statement => statement.all());
    },
  } };
  const context = {waitUntil() {}};
  async function session(headers, route = 'session') {
    const response = await worker.fetch(new Request('https://site.example/api/'+route,{headers}),environment,context);
    return {status:response.status,body:await response.json()};
  }
  const signedIn = {'oai-authenticated-user-id':'site-user-one','oai-authenticated-user-email':'person@example.org'};
  const firstDevice = await session(signedIn);
  const secondDevice = await session({...signedIn,'user-agent':'second-device'});
  assert.equal(firstDevice.status,200);
  assert.equal(secondDevice.body.workspaceId,firstDevice.body.workspaceId);
  const anotherAccount = await session({...signedIn,'oai-authenticated-user-id':'site-user-two'});
  assert.notEqual(anotherAccount.body.workspaceId,firstDevice.body.workspaceId);
  assert.equal((await session({})).status,401);
  assert.equal((await session({'oai-authenticated-user-id':'site-user-one'})).status,401);
  assert.equal((await session({'oai-authenticated-user-email':'person@example.org'})).status,401);

  const displayNameHeaders = {
    'oai-authenticated-user-full-name': encodeURIComponent('测试账号'),
    'oai-authenticated-user-full-name-encoding': 'percent-encoded-utf-8',
  };
  const named = await session({...signedIn,...displayNameHeaders},'state');
  assert.equal(named.status,200);
  assert.equal(named.body.accountDisplayName,'测试账号');
  const emailFallback = await session({...signedIn,...displayNameHeaders,
    'oai-authenticated-user-full-name':'%E4%'},'state');
  assert.equal(emailFallback.body.accountDisplayName,'person@example.org');
  const demo = await session(displayNameHeaders,'state');
  assert.equal(demo.body.capabilities.guest,true);
  assert.equal(Object.hasOwn(demo.body,'accountDisplayName'),false);
});
