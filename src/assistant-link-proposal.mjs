import { audit, content, str } from './domain.mjs';
import { captureWithRules } from './capture-rules.mjs';
import { prepareCapturedArchive } from './capture-archive.mjs';
import { intake } from './ingestion.mjs';
import { hash, id, now, Problem } from './store.mjs';

export async function stageLinkAsset(store, entry, input, {capture,signal} = {}) {
  const quote = str(input.quote,2000,'来源引文',{required:true,preserve:true});
  const draft = content(input);
  if (draft.type==='article') throw new Problem(400,'文章应通过文章库收录。');
  let captured;
  try {
    captured = await captureWithRules(store,capture,entry.original,{signal});
    if (typeof captured?.text!=='string' || !captured.text.trim() || captured.text.length>160000) {
      throw new Problem(422,'未能读取可用于整理的正文。');
    }
    if (captured.media?.length && !captured.contentBlocks) {
      throw new Problem(422,'未能保存网页图片与正文的位置，请在草稿箱补充原文。');
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    const submitted = await intake(store,{urls:[entry.original],articleOnly:true});
    return {text:'无法读取网页，已保存链接。请在草稿箱补充原文后继续。',label:'打开草稿箱',href:'#capture',
      data:{jobs:submitted.jobs,reason:String(error.message || '网页读取失败').slice(0,200)}};
  }
  if (!captured.text.includes(quote)) throw new Problem(400,'来源引文与采集的原文不一致。');
  const contentHash = await hash(captured.text);
  const fingerprint = await hash(JSON.stringify(['link-asset',entry.canonical,contentHash,draft.type]));
  return store.mutate(async()=>{
    let source = (await store.all('sources',{canonical_url:entry.canonical}))[0];
    if (source?.text && source.contentHash!==contentHash) {
      throw new Problem(409,'已保存的来源正文与本次采集不同，请先在草稿箱核对来源。');
    }
    const time = now();
    source ??= {id:id(),url:entry.original,canonicalUrl:entry.canonical,platform:entry.platform,
      title:str(captured.title,180,'来源标题') || entry.platform,text:'',contentHash:'',createdAt:time,files:[]};
    const prior = (await store.all('proposals',{source_id:source.id})).find(item=>
      item.status!=='rejected' && (item.fingerprint===fingerprint ||
        (item.origin==='assistant-link' && item.snapshotHash===contentHash && item.draft?.type===draft.type)));
    if (prior) return {value:{text:prior.status==='approved' ? '这个来源已通过审查并入库。' : '这个来源已经送审。',label:'查看审查记录',
      href:'#review?proposal='+encodeURIComponent(prior.id),data:{proposalId:prior.id,sourceId:source.id,existing:true}}};
    const archived = {...captured,url:source.url,canonicalUrl:source.canonicalUrl,contentHash};
    const prepared = captured.contentBlocks ? await prepareCapturedArchive(store,source,archived) :
      {source:{...source,...archived},ops:[store.put('sources',{...source,...archived})]};
    source = prepared.source;
    const snapshots = await store.all('source_snapshots',{source_id:source.id});
    const snapshot = {...source,id:id(),sourceId:source.id,contentHash,
      files:(source.files ?? []).map(({id,name,type})=>({id,name,type}))};
    const proposal = {id:id(),kind:'create',targetId:null,baseVersionId:null,sourceId:source.id,
      snapshotHash:contentHash,status:'pending',createdAt:time,reason:'根据用户要求整理链接内容，等待审查。',
      evidence:[{kind:'原文',quote}],draft,fingerprint,origin:'assistant-link',demo:false};
    return {value:{text:'已根据来源创建待审资产。',label:'查看待审卡片',
      href:'#review?proposal='+encodeURIComponent(proposal.id),data:{proposalId:proposal.id,sourceId:source.id,existing:false}},
      ops:[...prepared.ops,...snapshots.some(item=>item.contentHash===contentHash)?[]:[store.put('source_snapshots',snapshot,true)],
        store.put('proposals',proposal,true),audit(store,'proposal.create',proposal.id,{sourceId:source.id})]};
  });
}
