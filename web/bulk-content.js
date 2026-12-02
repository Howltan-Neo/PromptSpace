export function nonemptyLines(text) {
  return String(text).split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
}

export function parseTitleBlocks(text) {
  const items=[];
  let current;
  let fence='';
  for (const line of String(text).replace(/\r\n?/g,'\n').split('\n')) {
    const delimiter=line.match(/^ {0,3}(`{3,}|~{3,})/);
    const heading=!fence && line.match(/^#\s+(\S.*)$/);
    if (heading) {
      current={title:heading[1].trim(),lines:[]};
      items.push(current);
    } else if (current) {
      current.lines.push(line);
      if (delimiter) {
        if (!fence) fence=delimiter[1];
        else if (delimiter[1][0]===fence[0] && delimiter[1].length>=fence.length && line.trim()===delimiter[1]) fence='';
      }
    } else if (line.trim()) {
      throw new Error('请用「# 标题」开始第一条内容。');
    }
  }
  return items.map(({title,lines})=>({title,body:lines.join('\n').trim()}));
}
