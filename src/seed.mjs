import { newOnboarding, onboardingId } from './onboarding.mjs';

const examples = [
  ['architecture', '山谷里的光影建筑', 'image', '视觉设计', ['建筑', '海报', 'Midjourney'], '在山谷中雕刻一座陶土色建筑，以倾斜的自然光和深阴影营造空间感。', '一座赭红色砂岩美术馆嵌入安静的沙漠峡谷。建筑被一道不对称的深拱切开。柔蓝色天空、斜射夕阳、颗粒感材质，低视角建筑摄影，留出清晰的海报排版空间。生成高级感的建筑海报，全幅构图，无文字。', '/media/canyon.webp'],
  ['agents', '多代理任务拆解与协作', 'agent', '开发与协作', ['多代理', '任务规划', 'Codex'], '把复杂目标拆成可独立验收的任务，明确负责人、依赖与交付标准。', '为 {{goal}} 制定任务计划。先确定成功标准，把工作拆成独立子任务。按依赖安排并行执行，为每个子代理写明背景、文件范围和验收标准。主代理负责架构、集成和最终测试。适用于让 AI 自己拆任务并协调多个执行者。'],
  ['design', '界面去模板化审查', 'prompt', '视觉设计', ['UI 审查', '前端', '编辑式设计'], '逐屏检查网页层级、密度与交互反馈，让产品更有辨识度。', '审查 {{page}} 的布局、字色对比和组件层级。识别看起来像 AI 做的网页常见问题，例如重复卡片、无意义渐变、冗余标题和随意留白。用具体设计调整改善体验。'],
  ['paper', '复杂论文拆读指南', 'prompt', '研究与写作', ['论文', '研究方法', '证据'], '按研究问题、方法、证据与局限重建论文的论证结构。', '帮助我读懂 {{paper}}。先列研究问题和关键假设，解释专业术语。按方法、结果、证据和局限拆读复杂论文，区分作者实际结论与推断。必要时用一个贴近领域的反例说明。'],
  ['review', '代码审查检查清单', 'system', '开发与协作', ['code review', '可维护性', '测试'], '从现有调用者出发，核查边界条件、错误恢复、并发与回归。', 'Perform code review for {{change}}. Verify correctness, edge cases, data consistency, concurrency and maintaining existing behavior. Report actionable findings with evidence and practical fixes.'],
  ['grain', '蓝调胶片静物', 'image', '视觉设计', ['摄影', '胶片', '构图'], '冷蓝调光线、半透明纸与静物质感的摄影练习。', 'Editorial still life, cobalt blue backdrop, translucent folded rice paper around a smooth silver sphere, Kodak film grain, dramatic shadows. No text.', '/media/cobalt.webp'],
  ['notes', '访谈笔记提炼', 'workflow', '研究与写作', ['访谈', '归纳', '工作流'], '从零散的访谈记录中整理关键洞察和可追溯的引语。', '读取 {{notes}}，按主题整理用户洞察。说明每条结论的依据，保留具有代表性的引语和剩余问题。'],
  ['modules', '来源与证据标准', 'module', '研究与写作', ['引用', '证据', '复用模块'], '为分析结果补充来源、核实状态及有依据的推断。', '只为你能核对的内容引用来源。逐条区分原文、整理和推断。证据不足时标明尚待确认。'],
  ['editorial', 'Writing effective evaluations', 'article', '开发与协作', ['英文', '评估', 'X'], '示例摘录，介绍如何为模型行为建立可重复的评估。', 'Start with a small collection of representative tasks. Keep exact input and expected behavior in a reproducible test suite. Separate rubric quality from model quality.'],
  ['reading', '长文结构化阅读', 'skill', '研究与写作', ['Markdown', '长文', '信息提炼'], '按论证顺序整理长文，保留原始段落与注释。', '把 {{article}} 转成可检索的阅读笔记。保留核心段落，记录章节引用和可核实的问题。'],
];

export const defaultSettings = {
  id: 'workspace', theme: 'light', density: 'comfortable', view: 'cards', shortcuts: true,
  allowAI: false, chatModel: '', embeddingModel: '', aliases: {}, concurrency: 1,
};

export async function seed(store, {fixtures = false, welcome = true} = {}) {
  await store.mutate(async () => {
    if (await store.get('settings', 'workspace')) return {};
    if (!fixtures) {
      const ops = [store.put('settings',{...defaultSettings,seedExamplesRemoved:true},true)];
      if (welcome && !await store.get('settings', onboardingId)) {
        ops.push(store.put('settings',newOnboarding(),true));
      }
      return {ops};
    }
    const moment = Date.now();
    const time = days => new Date(moment - days * 86400000).toISOString();
    const collections = [
      { id: 'design', name: '视觉与设计', description: '品牌、界面与图像实验', parentId: null, color: 'violet' },
      { id: 'research', name: '研究与写作', description: '阅读、归纳和来源证据', parentId: null, color: 'clay' },
      { id: 'build', name: '开发与协作', description: '工程检查和任务编排', parentId: null, color: 'moss' },
    ];
    const source = {
      id: 'demo-source', title: '清晰记录 AI 工作中的证据', url: '', canonicalUrl: null,
      text: '将外部资料中的原句、你对材料的整理与分析中的推断分别记录。对于推断，补充一条说明它为何适用的依据。', platform: '示例资料',
      completeness: '完整示例', createdAt: time(1), files: [], demo: false,
    };
    const make = ([id, title, type, category, tags, summary, body, cover], i) => {
      const collection = category === '视觉设计' ? 'design' : category === '研究与写作' ? 'research' : 'build';
      return { id, title, type, category, tags, summary, body, cover: cover ?? '', version: 1,
        versionId: 'demo-version-' + id, collectionIds: [collection], favorite: [0, 1, 2, 4].includes(i),
        status: 'active', createdAt: time(i / 2), updatedAt: time(i / 2), usedAt: i < 4 ? time(i + 0.2) : null,
        sourceIds: id === 'modules' ? [source.id] : [], sourceType: id === 'editorial' ? 'X 英文帖子' : '',
        demo: false };
    };
    const assets = examples.map(make);
    const asset = assets.find(item => item.id === 'modules');
    const proposal = {
      id: 'demo-proposal', kind: 'update', targetId: asset.id, sourceId: source.id, baseVersionId: asset.versionId,
      status: 'pending', reason: '补充对推断的说明，便于回看用途和证据。',
      evidence: [{ kind: '原文', quote: '对于推断，补充一条说明它为何适用的依据。' }],
      draft: { title: asset.title, type: asset.type, category: asset.category, summary: asset.summary, tags: asset.tags,
        body: '只为你能核对的内容引用来源。\n逐条区分原文、整理和推断。\n说明推断的适用条件，附一条可核实的依据。\n证据不足时标明尚待确认。' },
      createdAt: time(1), demo: false,
    };
    return { ops: [
      store.put('settings', defaultSettings, true),
      ...collections.map(item => store.put('collections', { ...item, createdAt: time(10) }, true)),
      store.put('sources', source, true),
      ...assets.flatMap(item => [store.put('assets', item, true), store.put('versions', {
        id: item.versionId, assetId: item.id, n: 1, snapshot: item, note: '示例初始版本', actor: '示例',
        createdAt: item.createdAt, proposalId: null,
      }, true)]),
      store.put('proposals', proposal, true),
    ] };
  });
}

const oldExampleIds = new Set(examples.map(([id])=>id));

export async function removeSeedExamples(store, {force = false} = {}) {
  const settings = await store.get('settings','workspace');
  if (!force && settings?.seedExamplesRemoved) return;
  return store.mutate(async () => {
    const current = await store.get('settings','workspace');
    if (!force && current?.seedExamplesRemoved) return {};
    const [assets,proposals,compositions] = await Promise.all([
      store.all('assets'),store.all('proposals'),store.all('compositions'),
    ]);
    const removed = new Set(assets.filter(asset=>asset.demo === true && oldExampleIds.has(asset.id)).map(asset=>asset.id));
    const ops = [];
    for (const proposal of proposals) {
      if (proposal.id === 'demo-proposal' && proposal.demo === true) {
        ops.push(store.remove('proposals',proposal.id));
      } else if (removed.has(proposal.targetId)) {
        ops.push(store.put('proposals',{...proposal,targetId:null,baseVersionId:null,targetDeleted:true,
          status:proposal.status === 'pending' ? 'rejected' : proposal.status,resolvedAt:proposal.resolvedAt ?? new Date().toISOString()}));
      } else if (proposal.status === 'pending' && proposal.mergeIds?.some(id=>removed.has(id))) {
        ops.push(store.put('proposals',{...proposal,status:'rejected',targetDeleted:true,resolvedAt:new Date().toISOString()}));
      }
    }
    for (const composition of compositions) {
      if (!composition.assetIds?.some(id=>removed.has(id))) continue;
      const assetIds=composition.assetIds.filter(id=>!removed.has(id));
      ops.push(assetIds.length ? store.put('compositions',{...composition,assetIds}) : store.remove('compositions',composition.id));
    }
    for (const id of removed) ops.push(store.remove('assets',id));
    if (current && !current.seedExamplesRemoved) ops.push(store.put('settings',{...current,seedExamplesRemoved:true}));
    return {ops};
  });
}
