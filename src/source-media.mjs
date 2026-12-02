import { audit, object, requireRow, str } from './domain.mjs';
import { hash, id, Problem } from './store.mjs';

const maxBytes = 5 * 1024 * 1024;
const partLength = 960000;
const partType = 'application/x-promptspace-image-part';

export function decodeOriginalImage(data, type) {
  if (!['image/png','image/jpeg','image/webp','image/gif'].includes(type) ||
      typeof data !== 'string' || data.length < 4 || data.length > Math.ceil(maxBytes / 3) * 4 ||
      data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw new Problem(400,'原图类型或编码无效，单张原图最多 5 MiB。');
  }
  let binary;
  try { binary = atob(data); } catch { throw new Problem(400,'原图编码无效。'); }
  if (binary.length > maxBytes || btoa(binary) !== data) throw new Problem(400,'原图编码无效或超过 5 MiB。');
  const bytes = Uint8Array.from(binary, char=>char.charCodeAt(0));
  const marker = binary.slice(0,12);
  const valid = {
    'image/png': [...bytes.slice(0,8)].join(',') === '137,80,78,71,13,10,26,10',
    'image/jpeg': [...bytes.slice(0,3)].join(',') === '255,216,255',
    'image/gif': /^GIF8[79]a/.test(marker),
    'image/webp': marker.slice(0,4) === 'RIFF' && marker.slice(8,12) === 'WEBP',
  };
  if (!valid[type]) throw new Problem(400,'原图内容与声明的文件类型不符。');
  return bytes;
}

export async function archiveSourceFigure(store, sourceId, input) {
  object(input);
  str(sourceId,100,'文章来源',{required:true});
  const order = input.order;
  const entry = input.entry ?? null;
  if (!Number.isSafeInteger(order) || order < 1 || order > 10000 ||
      (entry !== null && (!Number.isSafeInteger(entry) || entry < 1 || entry > 10000))) {
    throw new Problem(400,'原图顺序或条目编号无效。');
  }
  const caption = str(input.caption,250,'图示说明');
  const raw = object(input.file);
  const name = str(raw.name,175,'附件名称',{required:true}).replace(/[\\\/\r\n]/g,'_');
  const type = str(raw.type,80,'附件类型',{required:true});
  const bytes = decodeOriginalImage(raw.data,type);
  const digest = await hash(raw.data);
  return store.mutate(async () => {
    const source = await requireRow(store,'sources',sourceId);
    const previous = (source.files ?? []).find(file=>file.kind==='original' && file.order===order);
    if (previous) {
      if (previous.digest !== digest || previous.type !== type || previous.entry !== entry) {
        throw new Problem(409,'该位置已有不同的原图，请核对后再导入。');
      }
      return {value:previous};
    }
    if ((source.files ?? []).length >= 100) throw new Problem(400,'来源附件数量已达上限。');
    const image = {id:id(),name,type,caption,entry,order,kind:'original',digest};
    const parts = [];
    if (raw.data.length > partLength) {
      for (let offset=0; offset<raw.data.length; offset+=partLength) {
        parts.push({id:id(),sourceId,name:'原图分块',type:partType,kind:'article-image-part',
          partOf:image.id,index:parts.length,data:raw.data.slice(offset,offset+partLength)});
      }
    }
    const root = parts.length
      ? {...image,sourceId,partIds:parts.map(part=>part.id),size:bytes.length}
      : {...image,sourceId,data:raw.data};
    return {value:image,ops:[
      store.put('files',root,true),
      ...parts.map(part=>store.put('files',part,true)),
      store.put('sources',{...source,files:[...(source.files ?? []),image]}),
      audit(store,'source.archive_figure',sourceId,{fileId:image.id,order,entry}),
    ]};
  });
}

export async function readFileBytes(store, file) {
  if (file.kind === 'article-image-part') throw new Problem(404,'找不到该附件。');
  if (!file.partIds) return Uint8Array.from(atob(file.data),char=>char.charCodeAt(0));
  if (file.kind !== 'original' || !Array.isArray(file.partIds) || !file.partIds.length || file.partIds.length > 8) {
    throw new Problem(409,'原图分块信息无效。');
  }
  const pieces = [];
  for (const [index,partId] of file.partIds.entries()) {
    const part = await requireRow(store,'files',partId);
    if (part.sourceId !== file.sourceId || part.kind !== 'article-image-part' || part.type !== partType ||
        part.partOf !== file.id || part.index !== index || typeof part.data !== 'string') {
      throw new Problem(409,'原图分块信息无效。');
    }
    pieces.push(part.data);
  }
  const data = pieces.join('');
  const bytes = decodeOriginalImage(data,file.type);
  if (bytes.length !== file.size || await hash(data) !== file.digest) throw new Problem(409,'原图内容校验失败。');
  return bytes;
}
