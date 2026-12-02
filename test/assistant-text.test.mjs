import test from 'node:test';
import assert from 'node:assert/strict';
import { renderAssistantText } from '../web/assistant-text.js';

test('assistant reply renders Markdown without allowing executable markup or links',()=>{
  const content=['## 原始资料','- **重点**','- [说明](https://example.com/notes)','',
    '> 引用','', '| 名称 | 值 |','| --- | --- |','| a | b |','',
    '```js','<img src=x onerror=alert(1)>','```','',
    '[不安全](javascript:alert) <script>alert(1)</script>'].join('\n');
  const markup=renderAssistantText(content);
  assert.match(markup,/<h4>原始资料<\/h4>/);
  assert.match(markup,/<li><strong>重点<\/strong><\/li>/);
  assert.match(markup,/href="https:\/\/example.com\/notes"/);
  assert.match(markup,/<blockquote>引用<\/blockquote>/);
  assert.match(markup,/<td>b<\/td>/);
  assert.match(markup,/<pre><code>&lt;img/);
  assert.doesNotMatch(markup,/<(?:img|script)\b|href="javascript:/);
});
