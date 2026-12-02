const escape = text => String(text ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);

function linkURL(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function inline(text) {
  const tokens = /\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^\s)]+)\)|(https?:\/\/[^\s<>]+?)(?=[\s<>]|$)|(?<!\*)\*([^*\n]+)\*(?!\*)/g;
  let output = '';
  let from = 0;
  for (const match of text.matchAll(tokens)) {
    output += escape(text.slice(from,match.index));
    const [token, code, bold, label, href, rawLink, italic] = match;
    const url = linkURL(href || rawLink);
    output += code ? '<code>'+escape(code)+'</code>' : bold ? '<strong>'+escape(bold)+'</strong>' :
      url ? '<a href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">'+escape(label || rawLink)+'</a>' :
      italic ? '<em>'+escape(italic)+'</em>' : escape(token);
    from=match.index+token.length;
  }
  return output+escape(text.slice(from));
}

const cells = line => line.trim().replace(/^\||\|$/g,'').split('|').map(cell=>inline(cell.trim()));

export function renderAssistantText(value) {
  const lines = String(value ?? '').replace(/\r\n?/g,'\n').split('\n');
  const output = [];
  let paragraph = [];
  const flush = () => {
    if (!paragraph.length) return;
    output.push('<p>'+paragraph.map(inline).join('<br>')+'</p>');
    paragraph=[];
  };
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    const fence = /^\s*`{3,}(\w*)/.exec(line);
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    const list = /^\s*(?:([-+*])|\d+[.)])\s+(.+)$/.exec(line);
    if (!line.trim()) { flush(); continue; }
    if (line.trim()==='$$' && lines.slice(i+1).some(value=>value.trim()==='$$')) {
      flush();
      const formula=[];
      while (lines[++i].trim()!=='$$') formula.push(lines[i]);
      output.push('<pre class="assistant-math" aria-label="公式源码">'+escape(formula.join('\n'))+'</pre>');
    } else if (fence) {
      flush();
      const code=[];
      while (i+1<lines.length && !/^\s*`{3,}\s*$/.test(lines[i+1])) code.push(lines[++i]);
      if (i+1<lines.length) i++;
      output.push('<div class="assistant-code"><button type="button" class="icon-button" aria-label="复制代码" data-assistant-action="copy-code">复制</button><pre><code>'+escape(code.join('\n'))+'</code></pre></div>');
    } else if (heading) {
      flush();
      const level=Math.min(6,heading[1].length+2);
      output.push('<h'+level+'>'+inline(heading[2])+'</h'+level+'>');
    } else if (line.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i+1] || '')) {
      flush();
      const header=cells(line);
      const rows=[];
      i++;
      while (i+1<lines.length && lines[i+1].includes('|')) {
        const row=cells(lines[++i]);
        if (row.length!==header.length) { i--; break; }
        rows.push('<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>');
      }
      output.push('<div class="assistant-table" tabindex="0" role="region" aria-label="回复表格"><table><thead><tr>'+header.map(cell=>'<th scope="col">'+cell+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>');
    } else if (list) {
      flush();
      const tag=list[1]?'ul':'ol';
      const pattern=list[1]?/^\s*[-+*]\s+(.+)$/:/^\s*\d+[.)]\s+(.+)$/;
      const items=[list[2]];
      while (i+1<lines.length && pattern.test(lines[i+1])) items.push(pattern.exec(lines[++i])[1]);
      output.push('<'+tag+'>'+items.map(item=>'<li>'+inline(item)+'</li>').join('')+'</'+tag+'>');
    } else if (/^>\s?/.test(line)) {
      flush();
      const quote=[line.replace(/^>\s?/,'')];
      while (i+1<lines.length && /^>\s?/.test(lines[i+1])) quote.push(lines[++i].replace(/^>\s?/,''));
      output.push('<blockquote>'+quote.map(inline).join('<br>')+'</blockquote>');
    } else paragraph.push(line);
  }
  flush();
  return output.join('');
}
