import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkText, cosineSimilarity, searchAssets } from '../src/search.mjs';

const assets = [
  {
    id: 'agents', type: 'Agent Prompt', title: '多代理任务拆解与协作',
    summary: '把复杂目标分解为并行子任务，并委派给多个智能体执行。',
    body: '先梳理依赖关系，再拆解工作、分配代理职责，并在主代理完成后综合审核。',
    tags: ['多代理', '任务规划', 'agent', 'orchestration'], category: '工作流',
  },
  {
    id: 'web', type: 'Design Prompt', title: '让网页呈现独特的产品设计',
    summary: '提升网页界面的视觉辨识度、排版质量和响应式体验。',
    body: '先确定品牌视觉语言，再完善 UI、UX、网格、字体与动效细节。',
    tags: ['网页设计', '前端', 'UI'], category: '视觉设计',
  },
  {
    id: 'research', type: 'Research Prompt', title: '复杂论文的证据与方法分析',
    summary: '分析研究设计、证据质量、方法限制和结论。',
    body: '逐段阅读论文，区分原文证据、作者观点、推断和局限。',
    tags: ['论文阅读', '研究'], category: '学习',
  },
  {
    id: 'poster', type: 'Image Prompt', title: '建筑主题海报的编辑式构图',
    summary: '创建有层次的建筑海报，兼顾构图、字体和色彩。',
    body: '结合建筑摄影、文字布局、视觉重心和高端杂志式版面。',
    tags: ['建筑', '海报', '排版'], category: '视觉设计',
  },
  {
    id: 'review', type: 'Code Prompt', title: 'Code review',
    summary: 'Review a pull request for correctness and security regressions.',
    body: 'Review source code and describe actionable defects with evidence.',
    tags: ['代码审查', 'pull request'], category: 'Engineering',
  },
  {
    id: 'saved-post', type: 'Post Prompt', title: 'Planning work with coding agents',
    summary: 'A post about delegating tasks to agents and validating their patches.',
    body: 'Plan concurrent work for a team of coding agents.',
    tags: ['agent', 'coding'], category: 'Engineering', sourceType: 'post',
    savedAt: '2026-11-23T08:00:00.000Z', sources: [{ title: 'Coding agents', author: 'Researcher', type: 'social post', url: 'https://example.com/post' }],
  },
  {
    id: 'unrelated', type: 'Recipe', title: '红烧茄子', summary: '家常菜做法', body: '茄子、蒜、酱油。', tags: ['菜谱'], category: '生活',
  },
];

test('finds relevant Chinese assets for natural-language descriptions without repeating the original keywords', () => {
  assert.equal(searchAssets(assets, '那个让 AI 自己拆任务的指令')[0]?.id, 'agents');
  assert.equal(searchAssets(assets, '让网页看起来不那么像 AI 做的')[0]?.id, 'web');
  assert.equal(searchAssets(assets, '帮我读懂一篇很复杂的论文')[0]?.id, 'research');
  assert.equal(searchAssets(assets, '生成高级感的建筑海报')[0]?.id, 'poster');
});

test('finds Chinese typos, English terms and searches aliases', () => {
  assert.equal(searchAssets(assets, '多代里')[0]?.id, 'agents');
  assert.equal(searchAssets(assets, 'multii-agent', { mode: 'fuzzy' })[0]?.id, 'agents');
  assert.equal(searchAssets(assets, 'code review')[0]?.id, 'review');
  assert.equal(searchAssets(assets, 'learning', { aliases: { learning: ['论文分析'] } })[0]?.id, 'research');
});

test('uses capture dates for recent-post searches and gives match explanations from the data', () => {
  const results = searchAssets(assets, '前几天收藏的那个英文帖子', { now: new Date('2026-11-25T08:00:00.000Z') });
  assert.equal(results[0]?.id, 'saved-post');
  assert.ok(results[0]?.reason.includes('来源'));
  assert.ok(searchAssets(assets, 'Planning coding agents')[0]?.id === 'saved-post');
  assert.deepEqual(searchAssets(assets, '某个从未保存过的化学公式'), []);
});

test('semantic search returns nothing without vectors and ranks chunk vectors by maximum cosine', () => {
  assert.deepEqual(searchAssets(assets, 'query', { mode: 'semantic' }), []);
  assert.deepEqual(searchAssets(assets.slice(0, 2), 'query', { mode: 'semantic', queryVector: [1, 0], vectors: { agents: { values: [[-1, 0], [0.8, 0]] } } }).map((result) => result.id), ['agents']);
  assert.equal(cosineSimilarity([1, 0], [0.25, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([], []), null);
});

test('chunks long text with overlap and handles empty text', () => {
  const chunks = chunkText('alpha beta gamma delta epsilon zeta', { maxTokens: 3, overlap: 1 });
  assert.deepEqual(chunks, [
    { index: 0, text: 'alpha beta gamma' },
    { index: 1, text: 'gamma delta epsilon' },
    { index: 2, text: 'epsilon zeta' },
  ]);
  assert.deepEqual(chunkText('   '), []);
});
