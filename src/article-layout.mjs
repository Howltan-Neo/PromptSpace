import { audit, object, requireRow, str } from './domain.mjs';
import { Problem } from './store.mjs';

// Offsets use JavaScript UTF-16 code units in the exact source text.
export async function saveArticleLayout(store, sourceId, input) {
  object(input);
  str(sourceId,100,'文章来源',{required:true});
  if (!Array.isArray(input.placements) || !input.placements.length || input.placements.length > 100) {
    throw new Problem(400,'文章图片位置列表无效。');
  }
  return store.mutate(async () => {
    const source = await requireRow(store,'sources',sourceId);
    if (typeof source.text !== 'string' || !source.text.trim()) throw new Problem(409,'请先保存文章正文。');
    const originals = (source.files ?? []).filter(file=>file.kind==='original').sort((a,b)=>a.order-b.order);
    if (originals.length !== input.placements.length) throw new Problem(400,'请提供全部原图的位置。');
    let lastOffset = 0;
    const placements = input.placements.map((value,index) => {
      object(value);
      const {order,offset} = value;
      if (!Number.isSafeInteger(order) || order !== originals[index]?.order ||
          !Number.isSafeInteger(offset) || offset < lastOffset || offset > source.text.length) {
        throw new Problem(400,'文章图片顺序或位置无效。');
      }
      // A position inside a surrogate pair would corrupt the character on display.
      if (offset > 0 && offset < source.text.length &&
          /[\uD800-\uDBFF]/.test(source.text[offset-1]) && /[\uDC00-\uDFFF]/.test(source.text[offset])) {
        throw new Problem(400,'文章图片位置不能拆开字符。');
      }
      lastOffset = offset;
      return {order,offset};
    });
    const layout = {version:1,baseText:source.text,placements};
    if (JSON.stringify(source.articleLayout) === JSON.stringify(layout)) {
      return {value:{count:placements.length,unchanged:true}};
    }
    return {
      value:{count:placements.length,unchanged:false},
      ops:[store.put('sources',{...source,articleLayout:layout}),audit(store,'source.save_article_layout',sourceId,{count:placements.length})],
    };
  });
}
