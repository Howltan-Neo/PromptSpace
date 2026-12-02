import { compareBase, audit, object, requireRow, str, writeVersion } from './domain.mjs';
import { decodeFile } from './ingestion.mjs';
import { hash, id, now, Problem } from './store.mjs';

export async function attachArticleIllustration(store, key, input) {
  const sourceId = str(input.sourceId,100,'文章来源',{required:true});
  const caption = str(input.caption,250,'图示说明',{required:true});
  if (input.entry !== undefined && (!Number.isInteger(input.entry) || input.entry < 1 || input.entry > 10000)) {
    throw new Problem(400,'原文条目编号无效。');
  }
  const entry = input.entry ?? null;
  const file = decodeFile(object(input.file));
  if (!file.type.startsWith('image/')) throw new Problem(400,'图示需要图片文件。');
  const digest = await hash(file.data);
  return store.mutate(async () => {
    const asset = await requireRow(store,'assets',key);
    if (!asset.sourceIds.includes(sourceId)) throw new Problem(409,'请为资产关联该文章来源后再附图。');
    const source = await requireRow(store,'sources',sourceId);
    const attachments = source.files ?? [];
    const known = attachments.find(item=>item.digest===digest && item.entry===entry && item.type===file.type);
    const image = known ?? {id:id(),name:file.name,type:file.type,caption,entry,digest};
    const cover = '/api/files/' + image.id;
    if (asset.cover === cover && asset.illustration?.caption === caption && asset.illustration.entry === entry) {
      return {value:asset};
    }
    compareBase(asset,input.baseVersionId);
    if (asset.status === 'trash') throw new Problem(409,'请先从回收站恢复资产。');
    const updated = {...asset,cover,illustration:{sourceId,caption,entry},versionId:id(),version:asset.version+1,updatedAt:now()};
    const operations = [
      ...known ? [] : [
        store.put('files',{...image,sourceId,data:file.data},true),
        store.put('sources',{...source,files:[...attachments,image]}),
      ],
      ...writeVersion(store,updated,'用户','附上文章原文图示'),
      audit(store,'asset.illustration',key,{sourceId,fileId:image.id}),
    ];
    return {value:updated,ops:operations};
  });
}
