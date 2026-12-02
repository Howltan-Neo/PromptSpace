import {renderAssistantText} from './assistant-text.js';

export const MAX_REVEAL_RATE = 72;
const segmenter = new Intl.Segmenter(undefined,{granularity:'grapheme'});
export const graphemes = text => Array.from(segmenter.segment(text),item=>item.segment);

export function revealRate(arrivalRate, backlog) {
  return Math.min(MAX_REVEAL_RATE,Math.max(24,arrivalRate * 0.8 + backlog / 3));
}

export async function readReplyEvents(stream,onEvent) {
  const reader=stream.getReader();
  const decoder=new TextDecoder();
  let pending='';
  try {
    for (;;) {
      const {value,done}=await reader.read();
      pending+=decoder.decode(value,{stream:!done});
      let end;
      while((end=pending.indexOf('\n'))>=0) {
        const line=pending.slice(0,end);
        pending=pending.slice(end+1);
        if(line.trim()) onEvent(JSON.parse(line));
      }
      if(done)break;
    }
    if(pending.trim())onEvent(JSON.parse(pending));
  } finally {
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

function scanStable(text,state) {
  let newline;
  let {end,fence,math,boundary}=state;
  while((newline=text.indexOf('\n',end))!==-1) {
    const line=text.slice(end,newline).trim();
    end=newline+1;
    const ticks=/^`{3,}/.exec(line);
    if(ticks && (!fence || /^`+$/.test(line) && ticks[0].length>=fence)) fence=fence?0:ticks[0].length;
    if(!fence && line==='$$') math=!math;
    if(!line && !fence && !math) boundary=end;
  }
  return {end,fence,math,boundary};
}
const emptyScan=()=>({end:0,fence:0,math:false,boundary:0});
export const stableBoundary=text=>scanStable(text,emptyScan()).boundary;

export function createReplyReveal({onPaint,onParse,canAnimate}) {
  let host;
  let raw='';
  let visible='';
  let stableLength=0;
  let scan=emptyScan();
  let units=[];
  let index=0;
  let rate=40;
  let receivedAt;
  let paintedAt;
  let credit=0;
  let frame;
  let tail;
  const stop=()=>{
    if(frame!==undefined) cancelAnimationFrame(frame);
    frame=undefined;
    paintedAt=undefined;
    credit=0;
  };

  function paint(chunk) {
    if(!host || !chunk) return;
    visible+=chunk;
    tail.appendData(chunk);
    // A blank line outside code or display math commits a self-contained Markdown block.
    if(chunk.includes('\n')) {
      scan=scanStable(visible,scan);
      if(scan.boundary>stableLength) {
        const html=renderAssistantText(visible.slice(stableLength,scan.boundary));
        onParse?.();
        const anchor=tail.parentElement;
        anchor.insertAdjacentHTML('beforebegin',html);
        stableLength=scan.boundary;
        tail.data=visible.slice(stableLength);
      }
    }
    onPaint?.();
  }

  function step(now) {
    frame=undefined;
    if(!host || index>=units.length) {stop();return;}
    if(!canAnimate()) {flush();return;}
    const elapsed=now-(paintedAt ?? now);
    paintedAt=now;
    credit+=Math.min(50,elapsed)*revealRate(rate,units.length-index)/1000;
    const size=Math.min(units.length-index,Math.floor(credit));
    if(size) {
      credit-=size;
      paint(units.slice(index,index+size).join(''));
      index+=size;
    }
    if(index<units.length) frame=requestAnimationFrame(step);
    else stop();
  }

  function flush() {
    stop();
    paint(raw.slice(visible.length));
    index=units.length;
  }

  function attach(node) {
    if(node===host) return;
    host=node;
    if(!host) {stop();return;}
    const stable=renderAssistantText(visible.slice(0,stableLength));
    if(stableLength)onParse?.();
    host.innerHTML=stable+'<div class="assistant-live-tail"></div>';
    tail=host.lastElementChild.appendChild(document.createTextNode(visible.slice(stableLength)));
    host.hidden=!raw;
    if(index<units.length && frame===undefined) frame=requestAnimationFrame(step);
  }

  function push(text, immediate=false) {
    if(text===raw) {if(immediate)flush();return;}
    if(!text.startsWith(raw)) {
      stop();raw='';visible='';stableLength=0;scan=emptyScan();units=[];index=0;receivedAt=undefined;
      const node=host;host=undefined;attach(node);
    }
    const now=performance.now();
    const suffix=text.slice(raw.length);
    const incoming=graphemes(suffix);
    if(receivedAt!==undefined) rate=rate*0.55+Math.min(144,incoming.length*1000/Math.max(40,now-receivedAt))*0.45;
    receivedAt=now;
    raw=text;
    if(!host) return;
    host.hidden=!raw;
    if(immediate || !canAnimate()) {flush();return;}
    units=index<units.length ? graphemes(units.slice(index).join('')+suffix) : incoming;
    index=0;
    if(!visible && units.length) {paint(units[0]);index=1;}
    if(index<units.length && frame===undefined) frame=requestAnimationFrame(step);
  }

  return {attach,push,flush,stop};
}
