import test from 'node:test';
import assert from 'node:assert/strict';
import { captureGitHub, runPipeline } from '../src/pipeline.mjs';
import { captureLocal, isPublicAddress } from '../src/local-capture.mjs';
import { createProvider } from '../src/provider.mjs';

const source = { title: 'Example', text: '先拆解任务。然后逐项检查证据。' };
const related = [{ id: 'asset-1', versionId: 'v1', title: '任务规划', type: 'prompt', body: '列出步骤', tags: [] }];
const analysis = { summary: '拆解任务', searchQueries: ['任务规划'], findings: [{ point: '拆解任务', evidence: '先拆解任务。', classification: '原文' }] };
const proposal = { kind: 'update', targetId: 'asset-1', reason: '补充检查', evidence: [{ quote: '然后逐项检查证据。', kind: '原文' }], draft: { title: '任务规划', type: 'prompt', category: '', summary: '', body: '列出步骤并检查证据', tags: [] } };
const review = { decisions: [{ index: 0, approved: true, reason: '证据可核对' }] };

function fakeProvider(replies) {
  let index = 0;
  return { async chat() { return { content: JSON.stringify(replies[index++]), usage: { total_tokens: 10 }, model: 'test-model' }; } };
}

test('workflow retrieves related assets after analysis, preserves base version and records actual calls', async () => {
  const steps = [];
  const calls = [];
  const result = await runPipeline({ source, provider: fakeProvider([analysis, { proposals: [proposal] }, review]),
    findRelated: async value => { assert.deepEqual(value.searchQueries, ['任务规划']); return related; },
    onStep: (name, status) => steps.push(`${name}:${status}`), onUsage: event => calls.push(event),
  });
  assert.deepEqual(steps, ['analysis:running', 'analysis:completed', 'related:running', 'related:completed', 'proposal:running', 'proposal:completed', 'review:running', 'review:completed']);
  assert.equal(result.proposals[0].baseVersionId, 'v1');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(call => call.stage), ['analysis', 'proposal', 'review']);
});

test('invalid or invented evidence fails the stage after recording provider usage', async () => {
  const calls = [];
  const steps = [];
  const invalid = { ...proposal, evidence: [{ quote: '不存在的引文', kind: '原文' }] };
  await assert.rejects(() => runPipeline({ source, assets: related, provider: fakeProvider([analysis, { proposals: [invalid] }]), onUsage: x => calls.push(x), onStep: (name, state) => steps.push(`${name}:${state}`) }), /引文/);
  assert.equal(calls.length, 2);
  assert.equal(steps.at(-1), 'proposal:failed');
});

test('review rejects proposals and unknown target assets cannot be injected', async () => {
  const rejected = await runPipeline({ source, assets: related, provider: fakeProvider([analysis, { proposals: [proposal] }, { decisions: [{ index: 0, approved: false, reason: '不充分' }] }]) });
  assert.equal(rejected.proposals.length, 0);
  const badTarget = { ...proposal, targetId: 'other' };
  await assert.rejects(() => runPipeline({ source, assets: related, provider: fakeProvider([analysis, { proposals: [badTarget] }]) }), /不存在/);
});

test('private, reserved, IPv4-mapped, and malformed addresses are blocked', async () => {
  for (const value of ['127.0.0.1', '10.0.0.1', '100.64.0.1', '169.254.169.254', '192.168.1.1', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '2001:db8::1', 'foo']) assert.equal(isPublicAddress(value), false, value);
  for (const value of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(value), true, value);
  for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://localhost/', 'http://name:pass@example.com/', 'file:///etc/passwd']) await assert.rejects(() => captureLocal(url), /地址|协议|HTTP/);
});

test('hosted capture requests only the fixed GitHub README API and rejects unsafe source links', async () => {
  let requested;
  const content = btoa('README example');
  const captured = await captureGitHub('https://github.com/example/project', { fetchImpl: async (url, init) => {
    requested = { url, init };
    return new Response(JSON.stringify({ encoding: 'base64', content }));
  } });
  assert.equal(requested.url, 'https://api.github.com/repos/example/project/readme');
  assert.equal(requested.init.redirect, 'error');
  assert.equal(captured.text, 'README example');
  assert.equal(captured.contentHash.length, 64);
  for (const url of ['https://github.com.evil.test/a/b', 'http://github.com/a/b', 'https://name:pass@github.com/a/b', 'https://github.com/a/b/issues']) await assert.rejects(() => captureGitHub(url), /GitHub/);
});

test('provider validates embedding shape, reports usage, and does not expose server error bodies', async () => {
  let payload;
  const provider = createProvider({ baseUrl: 'https://model.example/v1', apiKey: 'secret', model: 'text', embeddingBaseUrl: 'https://embed.example/v1', embeddingModel: 'vector', fetchImpl: async (url, init) => {
    payload = { url, body: JSON.parse(init.body), redirect: init.redirect };
    return new Response(JSON.stringify({ data: [{ index: 0, embedding: [0.2, 0.5] }], usage: { total_tokens: 2 } }));
  } });
  const result = await provider.embed({ input: '文本' });
  assert.equal(payload.url, 'https://embed.example/v1/embeddings');
  assert.equal(payload.redirect, 'manual');
  assert.deepEqual(result.vectors, [[0.2, 0.5]]);
  assert.deepEqual(result.usage, { total_tokens: 2 });
  const failed = createProvider({ baseUrl: 'https://model.example/v1', apiKey: 'secret', model: 'text', fetchImpl: async () => new Response('secret', { status: 403 }) });
  await assert.rejects(() => failed.chat({ messages: [] }), error => error.message.includes('403') && !error.message.includes('secret'));
});

test('provider supports plain-text results with per-request model selection', async () => {
  let sent;
  const provider = createProvider({ baseUrl: 'https://model.example/v1', apiKey: 'secret', model: 'default', fetchImpl: async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: '普通文本输出' } }] }));
  } });
  const result = await provider.chat({ messages: [{ role: 'user', content: '问题' }], model: 'alternate', temperature: 0.7, json: false });
  assert.equal(result.content, '普通文本输出');
  assert.equal(result.model, 'alternate');
  assert.equal(sent.temperature, 0.7);
  assert.equal('response_format' in sent, false);
});

test('provider keeps the runtime fetch receiver and forwards caller cancellation', async t => {
  const controller = new AbortController();
  const reason = new Error('cancelled by test');
  const started = Promise.withResolvers();
  t.mock.method(globalThis,'fetch',function (_url,{signal}) {
    assert.equal(this,globalThis);
    return new Promise((_,reject) => {
      signal.addEventListener('abort',() => reject(signal.reason),{once:true});
      started.resolve();
    });
  });
  const provider = createProvider({baseUrl:'https://model.example/v1', apiKey:'secret', model:'text', timeoutMs:1000});
  const result = provider.chat({messages:[],signal:controller.signal});
  await Promise.race([started.promise,result]);
  controller.abort(reason);
  await assert.rejects(result,error=>error===reason);
});

test('provider handles redirects in Worker-compatible mode without forwarding credentials', async () => {
  const requests = [];
  const provider = createProvider({baseUrl:'https://model.example/v1', apiKey:'fixture-key', model:'text', fetchImpl:async (url,options) => {
    requests.push([url,options.redirect]);
    return new Response(null,{status:307,headers:{Location:'https://redirect.example/'}});
  }});
  await assert.rejects(provider.chat({messages:[]}),/HTTP 307/);
  assert.deepEqual(requests,[['https://model.example/v1/chat/completions','manual']]);
});
