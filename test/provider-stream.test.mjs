import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {createProvider} from '../src/provider.mjs';

function providerFor({chunks, timeoutMs, interval, leaveOpen}) {
  return createProvider({baseUrl:'https://api.openai.com/v1',apiKey:'fixture',model:'fixture',timeoutMs,
    fetchImpl:async()=>new Response(new ReadableStream({
      async pull(controller) {
        if (!chunks.length) {
          if (!leaveOpen) controller.close();
          else await new Promise(()=>{});
          return;
        }
        await delay(interval);
        const chunk=chunks.shift();
        controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(chunk)+'\n\n'));
      },
    }),{headers:{'content-type':'text/event-stream'}}),
  });
}
const fragment = content => ({choices:[{delta:{content}}]});
const stop = {choices:[{delta:{},finish_reason:'stop'}]};

test('progress renews the idle timeout and a missing terminator does not block a finished reply',async()=>{
  const provider=providerFor({chunks:[fragment('前'),fragment('后'),stop],timeoutMs:150,interval:60,leaveOpen:true});
  const preview=[];
  const result=await provider.chat({messages:[],onText:value=>preview.push(value)});
  assert.deepEqual(preview,['前','前后']);
  assert.equal(result.content,'前后');
});

test('a stalled unfinished provider stream preserves the emitted preview and rejects promptly',async()=>{
  const provider=providerFor({chunks:[fragment('已有内容')],timeoutMs:100,interval:0,leaveOpen:true});
  const preview=[];
  await assert.rejects(provider.chat({messages:[],onText:value=>preview.push(value)}),/超时/);
  assert.deepEqual(preview,['已有内容']);
});
