import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDiff, diffLines, validateDiffDecisions } from '../src/diff.mjs';
import { parseVariables, renderTemplate } from '../src/variables.mjs';

test('calculates contiguous line change blocks with line positions and stable ids', () => {
  const before = '第一行\n旧内容\n保留的内容\n删除这一行';
  const after = '第一行\n新内容\n保留的内容\n新增内容';
  const blocks = diffLines(before, after);
  assert.deepEqual(blocks.map(({ oldStart, newStart, removed, added }) => ({ oldStart, newStart, removed, added })), [
    { oldStart: 2, newStart: 2, removed: ['旧内容'], added: ['新内容'] },
    { oldStart: 4, newStart: 4, removed: ['删除这一行'], added: ['新增内容'] },
  ]);
  assert.equal(blocks[0].id, diffLines(before, after)[0].id);
});

test('accepts all changes by default and retains each rejected block', () => {
  const before = 'A\nold one\nB\nold two\nC';
  const after = 'A\nnew one\nB\nnew two\nC';
  const blocks = diffLines(before, after);
  assert.equal(applyDiff(before, after).body, after);
  const result = applyDiff(before, after, { [blocks[0].id]: true, [blocks[1].id]: false });
  assert.equal(result.body, 'A\nnew one\nB\nold two\nC');
  assert.deepEqual(result.stats, {
    changedBlocks: 2, acceptedBlocks: 1, rejectedBlocks: 1,
    additions: 1, deletions: 1, totalAdditions: 2, totalDeletions: 2,
  });
  assert.equal(applyDiff(before, after, { [blocks[0].id]: 'reject' }).body, 'A\nold one\nB\nnew two\nC');
});

test('handles insertions, deletions, empty text, repeated lines and newlines safely', () => {
  assert.deepEqual(diffLines('', ''), []);
  assert.deepEqual(diffLines('same', 'same'), []);
  assert.equal(applyDiff('', 'new').body, 'new');
  assert.equal(applyDiff('one\ntwo', 'one').body, 'one');
  assert.equal(applyDiff('x\nx\ny', 'x\ny\ny').body, 'x\ny\ny');
  assert.equal(applyDiff('a\nb', 'a\n\nb').body, 'a\n\nb');
});

test('validates review decisions against actual changes', () => {
  const blocks = diffLines('before', 'after');
  assert.deepEqual(validateDiffDecisions(blocks, {}), { [blocks[0].id]: true });
  assert.throws(() => validateDiffDecisions(blocks, { 'not-a-change': true }), /Unknown change block/u);
  assert.throws(() => applyDiff('before', 'after', { [blocks[0].id]: 'skip' }), /Invalid change decision/u);
});

test('parses named required and defaulted variables without duplicating repeated fields', () => {
  assert.deepEqual(parseVariables('为{{audience}}撰写{{tone|友好}}，主题：{{ audience }}。'), [
    { name: 'audience', defaultValue: undefined, required: true },
    { name: 'tone', defaultValue: '友好', required: false },
  ]);
  assert.deepEqual(parseVariables('{{note?}}'), [{ name: 'note', defaultValue: undefined, required: false }]);
});

test('renders variable values and defaults, retaining missing required fields for review', () => {
  const template = '为{{audience}}，语气{{tone|专业}}，重复：{{audience}}';
  const preview = renderTemplate(template, { audience: '设计团队' });
  assert.equal(preview.text, '为设计团队，语气专业，重复：设计团队');
  assert.deepEqual(preview.missing, []);
  const incomplete = renderTemplate('{{name}}/{{optional|}}');
  assert.equal(incomplete.text, '{{name}}/');
  assert.deepEqual(incomplete.missing, ['name']);
  assert.equal(renderTemplate('note: {{note?}}').text, 'note: ');
  assert.throws(() => renderTemplate('{{name}}', {}, { strict: true }), /name/u);
  assert.equal(renderTemplate('{{name}}', new Map([['name', 'value']])).text, 'value');
});
