import test from 'node:test';
import assert from 'node:assert/strict';
import { exploreCaptureScope, findResearchSources } from '../src/capture-research.mjs';
import { invokeTool } from '../src/tool-registry.mjs';

test('depth discovery only follows the submitted origin and directory, and reports partial failure',async()=>{
  const seen = [];
  const root = 'https://example.com/docs/';
  const suffix = 'guide';
  const capture = async (url, options)=>{
    seen.push(url);
    assert.equal(options.noCloud,true);
    if (url===root) return {title:'Docs',relatedLinks:[root+suffix,root+suffix+'#same',root+'broken','https://example.com/outside',
      root+'admin/settings',root+'escaped%2foutside','https://other.example/docs/yes']};
    if (url.endsWith('broken')) throw Error('not available');
    return {title:'Guide',relatedLinks:[root+'api',root]};
  };
  const study = await exploreCaptureScope(root,{depth:2,limit:4,capture});
  assert.deepEqual(seen,[root,root+suffix,root+'broken']);
  assert.deepEqual(study.links,[root+suffix,root+'broken',root+'api']);
  assert.equal(study.partial,true);
});

test('public research only forwards requested keywords and reads one vetted source',async()=>{
  const calls = [];
  const sources = await findResearchSources('Rust',{tool:async (name,input)=>{
    calls.push([name,input]);
    if (name==='github-search') return {entries:[
      {title:'Rust',url:'https://github.com/rust-lang/rust',description:'Compiler'},
      {title:'Other',url:'https://github.com.evil.example/private'},
    ]};
    if (name==='hacker-news') return {entries:[{title:'Discussion',url:'https://news.ycombinator.com/item?id=12'}]};
    return {text:'Public README excerpt'};
  }});
  assert.equal(sources.length,2);
  assert.match(sources[0].excerpt,/README/);
  assert.equal(calls.length,3);
  await assert.rejects(()=>invokeTool({name:'research_public_topics',args:{query:'sensitive fact'},
    userText:'研究 Rust',research:()=>assert.fail('unexpected external call')}),{status:403});
  const result=await invokeTool({name:'research_public_topics',args:{query:'Rust'},userText:'研究 Rust',
    research:async query=>{assert.equal(query,'Rust');return sources;}});
  assert.equal(result.data.sources.length,2);
});
