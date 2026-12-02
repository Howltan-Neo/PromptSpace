import { audit } from './domain.mjs';
import { hash, id, Problem } from './store.mjs';
import { decodeOriginalImage } from './source-media.mjs';

const partLength = 960000;
const extensions = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'};

// Called inside the ingestion mutation so files, source and its snapshot commit together.
export async function prepareCapturedArchive(store, source, captured) {
  const media = captured.media ?? [];
  if (!Array.isArray(media) || media.length > 100) throw new Problem(400,'采集的图片数量无效。');
  const files = [...(source.files ?? [])];
  const ops = [];
  const orders = new Set();
  for (const item of media) {
    if (!Number.isSafeInteger(item.order) || item.order<1 || orders.has(item.order)) throw new Problem(400,'采集图片顺序无效。');
    orders.add(item.order);
    if (item.missing) continue;
    const bytes = decodeOriginalImage(item.data,item.type);
    const digest = await hash(item.data);
    const existing = files.find(file=>file.kind==='original' && file.order===item.order);
    if (existing) {
      if (existing.digest!==digest || existing.type!==item.type) throw new Problem(409,'原图位置已有不同内容，请核对后再保存。');
      continue;
    }
    if (files.length>=100) throw new Problem(400,'来源附件数量已达上限。');
    const image = {id:id(),name:'原图-'+item.order+'.'+extensions[item.type],type:item.type,
      caption:String(item.caption || '').slice(0,250),entry:null,order:item.order,kind:'original',digest};
    const parts = [];
    if (item.data.length>partLength) {
      for (let offset=0;offset<item.data.length;offset+=partLength) {
        parts.push({id:id(),sourceId:source.id,name:'原图分块',type:'application/x-promptspace-image-part',
          kind:'article-image-part',partOf:image.id,index:parts.length,data:item.data.slice(offset,offset+partLength)});
      }
    }
    const root = parts.length ? {...image,sourceId:source.id,partIds:parts.map(part=>part.id),size:bytes.length} :
      {...image,sourceId:source.id,data:item.data};
    files.push(image);
    ops.push(store.put('files',root,true),...parts.map(part=>store.put('files',part,true)));
  }
  const originalOrders = files.filter(file=>file.kind==='original').map(file=>file.order).sort((a,b)=>a-b);
  const placementOrders = (captured.articleLayout?.placements ?? []).map(item=>item.order);
  if (originalOrders.length!==placementOrders.length || originalOrders.some((order,index)=>order!==placementOrders[index])) {
    if (originalOrders.length) throw new Problem(409,'已有图片与本次文章结构不一致，请核对后再保存。');
  }
  const blocks = [];
  for (const [index,block] of (captured.contentBlocks ?? []).entries()) {
    if (!Number.isSafeInteger(block.start) || !Number.isSafeInteger(block.end) ||
      block.start<0 || block.end<block.start || block.end>captured.text.length) throw new Problem(400,'文章内容块位置无效。');
    blocks.push({...block,id:(await hash(captured.contentHash+':'+index+':'+block.kind+':'+block.start)).slice(0,32)});
  }
  const {media:discarded,contentBlocks:rawBlocks,...metadata} = captured;
  const updated = {...source,...metadata,url:source.url,canonicalUrl:source.canonicalUrl,files,contentBlocks:blocks};
  ops.push(store.put('sources',updated),audit(store,'source.capture_archive',source.id,{
    imageCount:media.length,missing:media.filter(item=>item.missing).length,blocks:blocks.length,
  }));
  return {source:updated,ops};
}
