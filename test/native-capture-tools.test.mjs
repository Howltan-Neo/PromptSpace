import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeTools, runNativeCaptureTool } from '../src/native-capture-tools.mjs';

test('native catalog uses fixed public origins and never attaches Cloud credentials',async()=>{
  assert.equal(new Set(nativeTools.map(rule=>rule.id)).size,nativeTools.length);
  const calls = [];
  const fetchImpl = async (url,options)=>{
    calls.push(url);
    assert.equal(options.redirect,'manual');
    assert.equal(options.headers.Authorization,undefined);
    if (url.startsWith('https://export.arxiv.org/')) return new Response('<feed><entry><title>Paper</title><summary>Abstract</summary><author><name>Author</name></author></entry></feed>');
    if (url.startsWith('https://api.github.com/repos/openai/openai-node/')) return url.endsWith('/latest')
      ? Response.json({tag_name:'v1.2.3'}) : Response.json([{title:'Public issue'}]);
    return Response.json({private:false,full_name:'openai/openai-node',stargazers_count:4,license:{spdx_id:'Apache-2.0'}});
  };
  const github = await runNativeCaptureTool('github-repo','https://github.com/openai/openai-node',{fetchImpl});
  assert.equal(github.license,'Apache-2.0');
  assert.equal(github.release.tag,'v1.2.3');
  assert.deepEqual((await runNativeCaptureTool('arxiv','1706.03762',{fetchImpl})).authors,['Author']);
  await assert.rejects(()=>runNativeCaptureTool('github-repo','https://github.com.evil.example/openai/openai-node',{fetchImpl}),/GitHub/);
  await assert.rejects(()=>runNativeCaptureTool('rss','https://127.0.0.1/test',{fetchImpl}),/公开域名/);
  assert.equal(calls.length,4);
});

test('GitHub API restrictions are visible and do not cause alternate requests',async()=>{
  let attempts=0;
  const fetchImpl = async ()=>{
    attempts++;
    return new Response(null,{status:403,headers:{'x-ratelimit-remaining':'0'}});
  };
  for (const tool of ['github-readme','github-repo']) {
    await assert.rejects(()=>runNativeCaptureTool(tool,'https://github.com/openai/openai-node',{fetchImpl}),
      error=>error.status===403 && /额度已用完/.test(error.message));
  }
  assert.equal(attempts,2);
});
