import test from 'node:test';
import assert from 'node:assert/strict';
import {graphemes,MAX_REVEAL_RATE,readReplyEvents,revealRate,stableBoundary} from '../web/assistant-reveal.js';

test('release respects Unicode clusters and a bounded rate across burst sizes',()=>{
  assert.deepEqual(graphemes('中e\u0301👩🏽‍💻🇨🇳'),['中','e\u0301','👩🏽‍💻','🇨🇳']);
  assert.ok(revealRate(58,40)>revealRate(26,4));
  assert.equal(revealRate(900,5000),MAX_REVEAL_RATE);
});

test('unfinished code, tables and display math stay in the active block',()=>{
  const first='# 标题\n\n';
  assert.equal(stableBoundary(first+'```js\nhello\n\n'),first.length);
  assert.equal(stableBoundary(first+'$$\nx\n\n'),first.length);
  assert.equal(stableBoundary(first+'|a|b|\n|---|---|\n|1|2|\n'),first.length);
  const code=first+'```js\nhello\n\n```\n\n';
  assert.equal(stableBoundary(code+'尾'),code.length);
});

test('network reader preserves UTF-8 and JSON split across individual bytes',async()=>{
  const values=[{type:'text',offset:0,text:'中👩🏽‍💻'},{type:'state'},{type:'done'}];
  const bytes=new TextEncoder().encode('\n'+values.map(value=>JSON.stringify(value)).join('\n'));
  const stream=new ReadableStream({start(controller){for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));controller.close();}});
  const found=[];
  await readReplyEvents(stream,value=>found.push(value));
  assert.deepEqual(found,values);
});
