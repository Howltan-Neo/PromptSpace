const normalize = value => value.normalize('NFKC').toLowerCase().trim();
const words = text => normalize(text).match(/[a-z0-9]+|\p{Script=Han}+/gu) ?? [];
const compact = text => words(text).join('');

function closeSpelling(term, word) {
  if (term.length<4 || Math.abs(term.length-word.length)>1) return false;
  let i = 0, j = 0, edits = 0;
  while (i<term.length && j<word.length) {
    if (term[i]===word[j]) { i++; j++; continue; }
    if (++edits>1) return false;
    if (term.length===word.length && term[i]===word[j+1] && term[i+1]===word[j]) {
      i+=2; j+=2;
    } else {
      if (term.length>=word.length) i++;
      if (word.length>=term.length) j++;
    }
  }
  return edits + term.length-i + word.length-j <= 1;
}

function termScore(term, field) {
  if (field.text.includes(term)) return 1;
  if (/^[a-z0-9]+$/.test(term)) return field.words.some(word=>closeSpelling(term,word)) ? .72 : 0;
  if (term.length<3) return 0;
  const pairs = [...new Set([...term].slice(0,-1).map((char,index)=>char+term[index+1]))];
  const matches = pairs.filter(pair=>field.text.includes(pair)).length;
  return matches/pairs.length >= .5 ? matches/pairs.length*.8 : 0;
}

export function searchLessons(catalog, query, categoryName) {
  const terms = words(normalize(query).replace(/怎么|怎样|如何|为什么|请问|能不能|一下|什么是|是什么|我的/g,' '));
  if (!terms.length) return [];
  const phrase = terms.join('');
  return catalog.map(item=>{
    const fields = [
      [item.title,8], [item.keywords,6], [item.summary,4], [categoryName(item.category),2],
      [[item.place,item.requires,item.trouble,...item.steps].filter(Boolean).join(' '),1],
    ].map(([value,weight])=>({text:compact(value),words:words(value),weight}));
    const full = fields.reduce((best,field)=>field.text.includes(phrase) ? Math.max(best,field.weight) : best,0);
    const matches = terms.map(term=>Math.max(...fields.map(field=>field.weight*termScore(term,field))));
    const coverage = matches.filter(Boolean).length/terms.length;
    const score = coverage>=.6 ? full*2 + matches.reduce((sum,match)=>sum+match,0)/terms.length : 0;
    return {item,score};
  }).filter(result=>result.score>1).sort((a,b)=>b.score-a.score).map(result=>result.item);
}
