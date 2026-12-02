import { cloudCaptureControls, nativeCaptureControls } from './capture-cloud-ui.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const when = value => {
  if (!value) return '暂无记录';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '暂无记录' : date.toLocaleString('zh-CN',{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
};
const status = {queued:'等待处理',running:'进行中',done:'已完成',failed:'失败',waiting:'等待补充',cancelled:'已取消',paused:'已暂停',pending:'待审查',authorized:'已授权',verified:'已验证连接',error:'最近调用异常',revoked:'已撤销',completed:'已完成',expired:'已到期',success:'成功'};
const stageNames = {capture:'读取网页',archive:'归档图文',analysis:'提炼资料',related:'检索相关资产',proposal:'送审卡片',review:'独立审查',done:'已完成',partial:'部分完成',authorization:'等待授权','model-settings':'等待模型配置'};
const modes = {
  workflow:['自动化流程','查看链接采集和资料处理的运行记录'],
  capture:['网页采集库','管理网站读取能力'],
  mcp:['外部 AI 连接','管理连接和可调用的工具'],
  tools:['能力与工具','查看助手可以使用的功能'],
  tasks:['任务运行记录','查看进度和失败原因'],
  usage:['用量与费用','查看模型调用和 Token 用量'],
};
const categoryNames = ['社交媒体','文章博客','新闻','开源技术','设计视觉','学术资料','实用工具','其他网站'];
const methodNames = ['官方 API','通用解析','专属规则','Crawl4AI','Cloud API','浏览器采集','AI 生成规则','AI 生成程序','人工维护'];

function header(title,description,back=true) {
  return `${back ? '<a class="studio-back text-link" href="#studio">← AI Studio</a>' : ''}
    <div class="page-heading"><div><h1>${escape(title)}</h1><p>${escape(description)}</p></div></div>`;
}
function empty(text) { return `<div class="studio-empty">${escape(text)}</div>`; }
function entry(view,title,description) {
  return `<a class="studio-entry" href="#studio?view=${view}"><span class="studio-entry-icon">${icon(({workflow:'compose',capture:'link',mcp:'link',tools:'spark',tasks:'review',usage:'table'})[view])}</span>
    <span><strong>${escape(title)}</strong><small>${escape(description)}</small></span>${icon('chevron')}</a>`;
}
function taskRows(items) {
  return items.length ? items.map(item=>{
    const steps=Array.isArray(item.steps) ? item.steps : [];
    const state=item.state==='done' && item.stage==='partial' ? '部分完成' :
      item.state==='waiting' && ['authorization','model-settings'].includes(item.stage) ? stageNames[item.stage] :
      status[item.state] || item.state || '未知状态';
    const current=stageNames[item.stage] || item.stage || '';
    const destination=item.sourceId ? '#capture' : item.conversationId ? '#studio?view=tasks' : '';
    return `<div class="studio-task-row"><div><strong>${escape(item.title || item.name || current || '资料处理')}</strong>
      <p>${current ? escape(current)+' · ' : ''}${escape(item.error || (item.updatedAt ? when(item.updatedAt) : when(item.createdAt)))}${item.captureEngine ? ' · '+escape(item.captureEngine)+' · '+escape(item.captureDurationMs)+' ms' : ''}</p>
      ${steps.length ? `<details><summary>查看执行阶段</summary><ol>${steps.map(step=>`<li>${escape(stageNames[step.step || step.name] || step.step || step.name)} · ${escape(status[step.status] || step.status || '未知状态')}${step.reused?(step.step==='capture'?' · 复用已保存原文':' · 复用已完成结果'):''}</li>`).join('')}</ol></details>` : ''}
      ${destination && item.sourceId ? `<a class="text-link" href="${destination}">查看收集记录</a>` : ''}
      ${item.assetId ? `<a class="text-link" href="#articles?read=${encodeURIComponent(item.assetId)}">查看文章</a>` : ''}
      ${item.proposalCount ? `<a class="text-link" href="#review?source=${encodeURIComponent(item.sourceId)}">查看待审卡片</a>` : ''}
      ${item.state==='waiting' && item.stage==='authorization' ? '<a class="text-link" href="#settings?view=assistant">打开资料处理设置</a>' : ''}
      ${item.state==='waiting' && item.stage==='model-settings' ? '<a class="text-link" href="#models">打开 API 连接</a>' : ''}
      ${item.state==='waiting' && item.stage==='capture' && item.sourceId ? '<a class="text-link" href="#studio?view=capture">测试或修复采集规则</a>' : ''}
    </div><span class="status">${escape(state)}</span></div>`;
  }).join('') : empty('暂无运行记录。');
}
function studioHome(data,tasks) {
  const recent = [...tasks,...(data.jobs || [])].sort((a,b)=>String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))).slice(0,5);
  return `${header('AI Studio','管理你的 AI 能力及自动化任务',false)}
    <div class="studio-entry-grid" data-teach-target="studio-tools">${Object.entries(modes).filter(([view])=>view!=='mcp'||(data.capabilities?.releaseStage??3)>=3)
      .map(([view,[title,desc]])=>entry(view,title,desc)).join('')}</div>
    <section class="panel studio-section"><div class="panel-head"><h2>最近运行</h2><a class="text-link" href="#studio?view=tasks">查看全部</a></div>${taskRows(recent)}</section>`;
}
const flowSteps=[
  ['capture','读取网页','检查链接、获取可访问的正文和媒体。'],
  ['archive','归档图文','按原文位置保存可核对的图文。'],
  ['analysis','提炼资料','提取原文 Prompt，必要时通过已授权模型补充。'],
  ['proposal','送审卡片','候选资料经批准后才写入正式卡片。'],
];
function workflowPage(data,tasks,selected) {
  const jobs = [...(data.jobs || []),...tasks].sort((a,b)=>String(b.updatedAt||b.createdAt).localeCompare(String(a.updatedAt||a.createdAt)));
  const [stage,label,description]=flowSteps.find(step=>step[0]===selected) ?? flowSteps[0];
  const stageRuns=jobs.filter(job=>job.stage===stage||job.steps?.some(step=>step.step===stage||step.name===stage));
  return `${header(...modes.workflow)}
    <section class="panel studio-section"><h2>智能链接采集流程</h2>
      <div class="studio-workflow" aria-label="智能链接采集流程">
        <span>识别链接类型</span>${icon('arrow')}${flowSteps.map(([id,title])=>`<button type="button" class="button button-secondary" data-studio-action="workflow-step" data-value="${id}" aria-pressed="${id===stage}">${title}</button>`).join(icon('arrow'))}
      </div><div class="studio-flow-detail"><h3>${label}</h3><p>${description}</p>
      <p class="muted small">已有 ${stageRuns.length} 项运行记录经过此阶段。</p>
      <details><summary>查看此阶段的运行</summary>${taskRows(stageRuns.slice(0,6))}</details></div>
      <div class="studio-inline-links"><a class="button button-secondary" href="#capture">打开草稿箱</a><a class="button button-secondary" href="#review">打开审查中心</a></div>
    </section><section class="panel studio-section"><div class="panel-head"><h2>运行记录</h2></div>${taskRows(jobs)}</section>`;
}
function capturePage(rules,filters,engine,cloud,native) {
  const builtIn = [
    ['微信','公众号文章正文、配图和 GIF。', '遇到微信验证时，保留链接并提示补充原文。'],
    ['小红书','公开笔记正文和可访问的配图，支持笔记短链。','跳转至登录或不可用页面时提示补充原文。'],
    ['X','公开帖子正文。网页未返回正文时尝试官方公开嵌入。','仅获取嵌入文字时，标记为部分采集。'],
    ['GitHub','公开仓库的 README，包含可提取的代码块。','仓库缺少 README 或访问受限时提示补充原文。'],
    ['知乎','公开专栏、问题正文和指定答案。','访问受限时保留链接并提示补充原文。'],
  ];
  const relevant=rules.filter(rule=>(!filters.category || rule.category===filters.category) &&
    (!filters.method || rule.method===filters.method) &&
    (!filters.query || [rule.name,rule.domain,rule.pathPrefix].some(item=>String(item || '').toLowerCase().includes(filters.query.toLowerCase()))));
  const summaries=categoryNames.filter(name=>rules.some(rule=>rule.category===name)).map(name=>
    `<button class="studio-category" type="button" data-studio-action="capture-category" data-value="${name}"><strong>${name}</strong><span>${rules.filter(rule=>rule.category===name).length} 项能力</span></button>`).join('');
  return `${header(...modes.capture)}
    <section class="panel studio-section"><div class="panel-head"><h2>通用采集引擎</h2>
      <span>${cloud?.mode==='cloud'?'Cloud API':cloud?.mode==='smart'?'智能选择':'本地优先'}</span></div>
      <p>自托管 Crawl4AI · ${!engine ? '状态未获取' : !engine.configured ? '尚未配置' : engine.connected ? '服务可达' : '服务暂不可达'}${engine?.version ? ' · '+escape(engine.version) : ''}</p>
      <div class="studio-inline-links"><button class="button button-secondary" type="button" data-action="setup-local-crawl">在电脑上配置 Crawl4AI</button></div>
      <label class="studio-engine-toggle"><input id="studio-engine-fallback" type="checkbox"${engine?.fallback?' checked':''}${engine?.fallbackEditable?'':' disabled'}>专用采集失败时自动尝试通用采集</label>
      <details class="studio-client"><summary>连接和采集测试</summary>
        ${engine?.connected ? '<p>服务允许 '+escape(engine.allowedHosts)+' 个域名。</p>' : ''}
        ${engine?.configured ? '<form id="studio-engine-test" class="studio-rule-test"><label for="studio-engine-url">公开 HTTPS 测试网址</label><div><input id="studio-engine-url" name="url" type="url" required><button class="button button-secondary" type="submit">测试采集</button></div></form>' : ''}
        <p id="studio-engine-result" role="status">${engine?.lastTest ? escape((engine.lastTest.ok ? '上次测试成功 · '+engine.lastTest.title+' · '+engine.lastTest.textLength+' 字' : '上次测试未通过 · '+engine.lastTest.reason)+' · '+engine.lastTest.durationMs+' ms') : '尚无采集测试记录。'}</p>
      </details>
      ${cloudCaptureControls(cloud)}
    </section>
    <section class="panel studio-section"><div class="panel-head"><h2>内置采集</h2><a class="text-link" href="#capture">去草稿箱提交链接</a></div>
      <div class="studio-platform-list">${builtIn.map(([name,scope,limit])=>`<details><summary><strong>${name}</strong><span>${scope}</span><small>专用</small></summary><p>${limit}</p></details>`).join('')}</div>
      ${nativeCaptureControls(native)}
    </section>
    <div class="studio-metrics"><div><span>内置采集器</span><strong>${builtIn.length}</strong></div><div><span>已配置通用引擎</span><strong>${engine?.configured?1:0}</strong></div><div><span>自定义规则</span><strong>${rules.length}</strong></div></div>
    ${summaries ? `<div class="studio-category-grid">${summaries}</div>` : ''}
    <section class="panel studio-section"><div class="panel-head"><h2>采集规则</h2><button class="button button-secondary" type="button" data-studio-action="new-rule">新建规则</button></div><div class="studio-filter-row">
      <label class="search-box">${icon('search')}<input id="studio-rule-search" type="search" value="${escape(filters.query)}" placeholder="搜索名称或域名" aria-label="搜索采集能力"></label>
      <label>来源类别<select id="studio-rule-category"><option value="">全部类别</option>${categoryNames.map(name=>`<option value="${name}"${name===filters.category?' selected':''}>${name}</option>`).join('')}</select></label>
      <label>采集方式<select id="studio-rule-method"><option value="">全部方式</option>${methodNames.map(name=>`<option value="${name}"${name===filters.method?' selected':''}>${name}</option>`).join('')}</select></label>
    </div><div class="studio-rule-list">${relevant.length ? relevant.map(rule=>{
      const test=rule.tests?.at(-1);
      const testState=test ? test.ok===true?'最近测试通过':test.ok===false?'需要检查':'测试完成' : '尚未测试';
      return `<button type="button" class="studio-rule-row" data-studio-action="rule-detail" data-id="${escape(rule.id)}"><span><strong>${escape(rule.name)}</strong><small>${escape(rule.domain)}${escape(rule.pathPrefix || '/')} · ${escape(rule.category || '其他网站')} · ${escape(rule.method || '采集规则')}</small></span>
        <span>${escape(rule.enabled===false?'已停用':testState)} ${icon('chevron')}</span></button>`;
    }).join('') : empty(filters.query || filters.category || filters.method ? '没有匹配的采集能力。' : '还没有保存的网站采集规则。')}</div></section>`;
}
function captureDetail(rule,test) {
  const tests=Array.isArray(rule.tests)?rule.tests:[];
  const versions=Array.isArray(rule.versions)?rule.versions:[];
  return `<div class="studio-detail-header"><div><h2>${escape(rule.name)}</h2><p>${escape(rule.domain)}${escape(rule.pathPrefix || '/')}</p></div>
    <button class="button button-secondary" type="button" data-studio-action="close-rule">返回列表</button></div>
    <section class="panel studio-section"><h3>采集信息</h3><p>${escape(rule.category || '其他网站')} · ${escape(rule.method || '采集规则')} · ${rule.enabled===false?'已停用':'已启用'}</p>
      <form id="studio-rule-test" class="studio-rule-test"><label for="studio-test-url">测试网址</label><div><input id="studio-test-url" name="url" type="url" required placeholder="https://example.com/article"><button class="button button-primary" type="submit">测试</button></div>
        <label for="studio-test-version">测试版本</label><select id="studio-test-version" name="versionId">${versions.map(version=>`<option value="${escape(version.id)}">版本 ${escape(version.number)}${version.id===rule.activeVersion?' · 当前':''}</option>`).join('')}</select></form>
      ${test ? `<div class="studio-test-result"><h4>测试结果</h4><p>${escape(test.message || (test.success===true?'测试通过':test.success===false?'测试未通过':'已取得结果'))}</p>
        ${test.title ? `<p><strong>标题</strong> ${escape(test.title)}</p>`:''}
        ${test.text ? `<details><summary>正文预览</summary><div class="studio-pre">${escape(String(test.text).slice(0,10000))}</div></details>`:''}
        ${Array.isArray(test.images) ? `<p>发现 ${test.images.length} 张图片</p>`:''}</div>` : ''}
      ${rule.activeVersion ? `<button class="button button-secondary" type="button" data-studio-action="toggle-rule" data-id="${escape(rule.id)}" data-value="${rule.enabled===false?'true':'false'}">${rule.enabled===false?'启用':'停用'}</button>` : ''}
      <details class="studio-repair"><summary>让 AI 生成候选规则</summary><p>需要将网页结构发送给当前模型。生成后请测试候选版本。</p>
        <form id="studio-rule-repair" class="studio-rule-test"><label for="studio-repair-url">网页地址</label><input id="studio-repair-url" type="url" name="url" required>
          <label for="studio-repair-reason">需要改进的地方</label><input id="studio-repair-reason" name="reason" maxlength="500">
          <button class="button button-secondary" type="submit">生成候选版本</button></form></details>
    </section>
    <details class="panel studio-section"><summary>规则与历史</summary><p>方式 · ${escape(rule.method || '规则')}</p>
      <p>最近测试 · ${tests.length ? escape(when(tests.at(-1).at)) : '暂无记录'} · 通过 ${rule.stats?.success ?? 0}/${rule.stats?.tests ?? 0}</p>
      ${versions.length ? `<ul class="studio-versions">${versions.map((version,index)=>`<li><span>版本 ${escape(version.number || version.version || index+1)} ${version.id===rule.activeVersion?'· 当前':''}</span>
        ${version.id!==rule.activeVersion ? `<button type="button" class="button button-secondary" data-studio-action="activate-rule" data-id="${escape(rule.id)}" data-value="${escape(version.id)}">启用此版本</button>` : ''}
        <details><summary>查看规则</summary><div class="studio-pre">${escape(JSON.stringify(version.rule,null,2))}</div></details></li>`).join('')}</ul>` : '<p>暂无版本记录。</p>'}</details>`;
}
const captureFields = [['title','标题'],['body','正文'],['author','作者'],['images','图片'],['date','发布时间'],
  ['code','代码块'],['tables','表格'],['links','相关链接'],['videos','视频链接']];
function newRulePage(engine,cloud) {
  const cloudReady = Boolean(cloud?.enabled && cloud.taskCredits>=2);
  const ready = engine?.configured || cloudReady;
  return `${header(...modes.capture)}<section class="panel studio-section"><div class="panel-head"><h2>新建规则</h2>
    <button type="button" class="button button-secondary" data-studio-action="cancel-new-rule">返回</button></div>
    <details class="studio-client"><summary>AI 辅助创建采集规则</summary><form id="studio-rule-preview" class="form-grid"><div class="field"><label for="rule-example">目标网站</label><input id="rule-example" name="url" type="url" required></div>
    <fieldset class="studio-capture-fields"><legend>希望采集的内容</legend>${captureFields.map(([value,label],index)=>`<label><input type="checkbox" name="fields" value="${value}"${index<4?' checked':''}>${label}</label>`).join('')}</fieldset>
    <div class="field"><label for="rule-goal">补充要求（可选）</label><input id="rule-goal" name="reason" maxlength="500"></div>
    ${cloudReady?`<label class="studio-engine-toggle"><input name="cloud" type="checkbox"${engine?.configured?'':' required'}>使用 Cloud 读取示例页并预留 2 积分</label>`:''}
    <button type="submit" class="button button-secondary"${ready?'':' disabled'}>生成并测试</button><div id="studio-rule-preview-status" role="status">${ready?'':'连接通用采集引擎后可生成和测试。'}</div><pre id="studio-rule-preview-text" class="studio-pre" hidden></pre></form></details>
    <form id="studio-new-rule" class="form-grid">
      <div class="field"><label for="rule-name">名称</label><input id="rule-name" name="name" required maxlength="100"></div>
      <div class="field"><label for="rule-domain">域名</label><input id="rule-domain" name="domain" required placeholder="example.com" maxlength="253"></div>
      <div class="field"><label for="rule-prefix">路径前缀</label><input id="rule-prefix" name="pathPrefix" required value="/" maxlength="300"></div>
      <div class="field"><label for="rule-category">来源类别</label><select id="rule-category" name="category">${categoryNames.map(name=>`<option>${name}</option>`).join('')}</select></div>
      <div class="field"><label for="rule-engine">采集引擎</label><select id="rule-engine" name="engine"><option value="">内置解析</option>${engine?.configured ? '<option value="crawl4ai">Crawl4AI 自托管</option>' : ''}${cloudReady?'<option value="cloud">Cloud API（按预算使用积分）</option>':''}</select></div>
      <div class="field"><label for="rule-content">正文选择器</label><input id="rule-content" name="contentSelector" required placeholder="article .content"></div>
      <details><summary>其他选择器</summary>
        <div class="field"><label for="rule-title">标题</label><input id="rule-title" name="titleSelector"></div>
        <div class="field"><label for="rule-author">作者</label><input id="rule-author" name="authorSelector"></div>
        <div class="field"><label for="rule-date">日期</label><input id="rule-date" name="dateSelector"></div></details>
      <p>保存后需测试规则，再启用。</p><button class="button button-primary" type="submit">保存规则</button></form></section>`;
}
function clientScopeFields(tools,selected) {
  return tools.map(tool=>`<label class="studio-tool-option"><input type="checkbox" name="scope" value="${escape(tool.name)}"${selected.includes(tool.name)?' checked':''}>
    <span><strong>${escape(tool.title || tool.name)}</strong><small>${escape(tool.description || '')} · L${escape(tool.level ?? 1)}</small></span></label>`).join('');
}
function independentClients(info,tools,secret) {
  const clients=info?.clients ?? [];
  const endpoint=new URL('/mcp/client',location.origin).href;
  return `<section class="panel studio-section"><h2>独立客户端</h2><p class="muted small">支持 HTTP Bearer 凭证的客户端可分别授权。资产正文修改仍提交到审查中心。</p>
    <details><summary>接入方式</summary><p>地址 <code>${escape(endpoint)}</code></p><p>使用 Streamable HTTP，在 Authorization 请求头中提供 Bearer 凭证。</p></details>
    ${secret ? `<div class="studio-confirm"><label for="mcp-client-secret">新凭证仅显示一次</label>
      <input id="mcp-client-secret" type="password" value="${escape(secret)}" readonly autocomplete="off">
      <button class="button button-secondary" type="button" data-studio-action="copy-client-token">复制凭证</button>
      <button class="button button-secondary" type="button" data-studio-action="hide-client-token">关闭</button></div>` : ''}
    ${clients.map(client=>`<details class="studio-client"><summary><strong>${escape(client.title)}</strong> · ${escape(status[client.status] || client.status)}</summary>
      <p>最近成功调用 · ${escape(when(client.lastSuccessAt))}　有效期 · ${escape(when(client.expiresAt))}</p>
      ${client.status==='revoked'?'':`<form class="studio-client-form form-grid" data-client-id="${escape(client.id)}">
      <div class="studio-tool-list">${clientScopeFields(tools,client.scopes)}</div>
      <div class="toolbar-left"><button class="button button-secondary" type="submit">更新此客户端权限</button>
      <button class="button button-secondary" type="button" data-studio-action="rotate-client" data-id="${escape(client.id)}">轮换凭证</button></div>
      <details><summary>撤销</summary><p>撤销后，此客户端将无法访问工作区。</p><button type="button" class="button button-danger" data-studio-action="revoke-client" data-id="${escape(client.id)}">确认撤销</button></details></form>`}</details>`).join('')}
    <details class="studio-client"><summary>授权新客户端</summary><form id="studio-new-client" class="form-grid">
      <div class="field"><label for="studio-client-name">客户端名称</label><input id="studio-client-name" name="title" required maxlength="120" placeholder="我的 Codex"></div>
      <div class="field"><label for="studio-client-days">有效期</label><select id="studio-client-days" name="days"><option value="7">7 天</option><option value="30" selected>30 天</option><option value="90">90 天</option></select></div>
      <div class="studio-tool-list">${clientScopeFields(tools,tools.filter(tool=>tool.level===1).map(tool=>tool.name))}</div>
      <button class="button button-primary" type="submit">授权并生成凭证</button></form></details></section>`;
}
function mcpPage(info,confirm,pendingScopes,secret) {
  const grant=info?.grant;
  const calls=Array.isArray(info?.calls)?info.calls:[];
  const tools=Array.isArray(info?.tools)?info.tools:[];
  const scopes=new Set(confirm ? pendingScopes : grant?.scopes ?? tools.filter(tool=>tool.level===1).map(tool=>tool.name));
  return `${header(...modes.mcp)}
    <section class="panel studio-section"><div class="panel-head"><div><h2>Sites 原生连接</h2><p>${info?.mode==='local'?'未发布到 Sites':grant ? escape(status[grant.status] || grant.status) : '等待授权'}</p></div>
      ${info?.mode==='native'?'<button type="button" class="button button-secondary" data-studio-action="test-mcp">测试连接</button>':''}</div>
      <p>最近成功调用 · ${escape(when(grant?.lastSuccessAt))}</p><p>授权创建后，需要由客户端实际连接并调用工具。</p></section>
    ${info?.mode==='native'?`<section class="panel studio-section"><h2>原生连接权限</h2><form id="studio-mcp-form">
      <div class="studio-tool-list">${clientScopeFields(tools.filter(tool=>tool.level===1),[...scopes]) || empty('暂无可授权的工具。')}</div>
      ${confirm ? `<div class="studio-confirm" role="alert"><p>确认更新这些工具的访问权限？</p><button class="button button-primary" type="submit">确认授权</button>
        <button class="button button-secondary" type="button" data-studio-action="cancel-mcp-confirm">返回</button></div>` :
        `<button class="button button-primary" type="button" data-studio-action="confirm-mcp">保存权限</button>`}
      ${grant && grant.status!=='revoked' ? '<button class="button button-secondary" type="button" data-studio-action="revoke-mcp">撤销授权</button>' : ''}
    </form></section>${independentClients(info,tools,secret)}`:''}<section class="panel studio-section"><h2>最近调用记录</h2>
      ${calls.length ? calls.slice(0,20).map(call=>`<div class="studio-task-row"><div><strong>${escape(call.tool)}</strong><p>${escape(when(call.createdAt))}</p></div><span>${escape(status[call.status] || call.status)}</span></div>`).join('') : empty('暂无客户端调用记录。')}</section>`;
}
function toolsPage(info) {
  return `${header(...modes.tools)}<section class="panel studio-section"><div class="studio-tool-list">
    ${info?.tools?.length ? info.tools.map(tool=>`<div class="studio-tool-row"><div><strong>${escape(tool.title || tool.name)}</strong><p>${escape(tool.description || '')}</p></div>
      <span>L${escape(tool.level ?? 1)}</span></div>`).join('') : empty('暂无可用工具信息。')}</div></section>`;
}
function tasksPage(data,tasks) {
  const all=[...tasks,...(data.jobs || [])].sort((a,b)=>String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
  return `${header(...modes.tasks)}<section class="panel studio-section">${taskRows(all)}</section>`;
}
function usagePage(record, recentOpen) {
  if(!record)return `${header(...modes.usage)}${empty('还未加载用量。')}`;
  const counts=number=>Number(number ?? 0).toLocaleString('zh-CN');
  const taskLabels={assistant:'AI 助手',ingestion:'文章知识提炼','article-prompts':'Prompt 整理','article-redo':'草稿重做',
    'capture-rule-repair':'采集规则修复',index:'更新语义索引',search:'语义搜索'};
  const supplierLabels={deepseek:'DeepSeek',apinebula:'APINebula',openai:'OpenAI',relay:'自定义服务',unknown:'未记录供应商'};
  const max=Math.max(1,...record.byDay.map(item=>item.tokens));
  const amount=record.usageKnown ? counts(record.tokens) : '—';
  return `${header(...modes.usage)}
    <form id="studio-usage-range" class="panel studio-filter-row studio-usage-filter">
      <label>月份<input type="month" name="month" value="${escape(record.month)}" required></label>
      <label>供应商<select name="provider"><option value="">全部供应商</option>${record.providers.map(supplier=>
        `<option value="${escape(supplier)}"${record.provider===supplier?' selected':''}>${escape(supplierLabels[supplier]||supplier)}</option>`).join('')}</select></label>
      <button class="button button-secondary" type="submit">查看</button></form>
    <div class="studio-metrics"><div><span>已记录的 Token</span><strong>${amount}</strong></div>
      <div><span>有记录的模型调用</span><strong>${counts(record.requests)}</strong></div><div><span>费用</span><strong>未知</strong></div>
      <div><span>链接采集提交</span><strong>${counts(record.captureCount)}</strong></div><div><span>MCP 调用</span><strong>${counts(record.mcpCount)}</strong></div></div>
    ${record.cloud?.calls ? `<p>Cloud 调用 ${counts(record.cloud.calls)} 次 · 已报告 ${counts(record.cloud.reportedCredits)} 积分${record.cloud.unknownCalls?' · '+counts(record.cloud.unknownCalls)+' 次未返回积分':''}</p>`:''}
    <p class="studio-note">按 UTC 月份统计。供应商账单费用未返回。输入、缓存和推理 Token 只显示供应商实际提供的值。
      ${record.usageKnown<record.requests?` ${record.requests-record.usageKnown} 条调用未返回 Token 用量。`:''}</p>
    ${record.budget.limit ? `<section class="panel studio-section"><h2>本月预算</h2><p>${counts(record.budget.used)} / ${counts(record.budget.limit)} Token · 预留 ${counts(record.budget.reserved)}</p>
      <a class="text-link" href="#settings?view=assistant">调整预算</a></section>`:''}
    <section class="panel studio-section"><h2>按日用量</h2>${record.byDay.length?`<div class="studio-usage-chart">${record.byDay.map(item=>`
      <div><time datetime="${escape(item.name)}">${escape(item.name.slice(5))}</time><meter value="${item.tokens}" min="0" max="${max}" aria-label="${escape(item.name)}">${item.tokens}</meter><span>${counts(item.tokens)}</span></div>`).join('')}</div>`:empty('本月暂无用量。')}</section>
    <section class="panel studio-section"><h2>按任务类型</h2>${record.byTask.map(item=>`<div class="studio-task-row"><strong>${escape(taskLabels[item.name]||item.name)}</strong>
      <span>${counts(item.requests)} 次 · ${counts(item.tokens)} Token</span></div>`).join('')||empty('暂无模型调用。')}</section>
    <section class="panel studio-section profile-activity studio-recent-usage">
      <details data-recent-usage${recentOpen?' open':''}><summary>最近调用</summary>${record.entries.length ? record.entries.map(item=>`<details class="studio-usage-entry"><summary><strong>${escape(item.model || '模型请求')}</strong><span>${escape(taskLabels[item.kind]||item.kind||'调用')} · ${escape(when(item.createdAt))}
      · ${Number.isFinite(item.usage?.total_tokens)?counts(item.usage.total_tokens)+' Token':'用量未知'}</span></summary>
      ${[['prompt_tokens','输入'],['completion_tokens','输出'],['cached_tokens','缓存'],['reasoning_tokens','推理']].filter(([field])=>Number.isFinite(item.usage?.[field]))
        .map(([field,label])=>`<p>${label} · ${counts(item.usage[field])}</p>`).join('')}
      ${item.jobId?`<a href="#capture">查看草稿任务</a>`:item.taskId?`<a href="#studio?view=tasks">查看运行记录</a>`:''}</details>`).join('') : empty('暂无模型调用记录。')}</details>
      <button type="button" class="button button-secondary" data-studio-action="clear-recent-usage"${record.entries.length?'':' disabled'}>一键清理</button>
    </section>`;
}
export function studioPage(view='') {
  return `<div class="studio-page" data-studio-view="${escape(view)}"><div class="studio-loading" role="status">正在加载…</div></div>`;
}
export function profileIdentity(data) {
  const guest = Boolean(data.capabilities?.guest);
  const displayName = guest ? '' : data.accountDisplayName;
  return {
    displayName,
    name: displayName || (guest ? '公开演示' : '我的空间'),
    kind: guest ? '登录后查看个人资料' : displayName ? 'ChatGPT 账号' : data.capabilities?.hosted ? '站点工作区' : '本机工作区',
    initial: Array.from(displayName || '')[0]?.toLocaleUpperCase() || '',
    avatarIcon: guest ? 'nav-guest' : 'nav-profile',
  };
}

export function profilePage(data) {
  const profile=profileIdentity(data);
  const active=(data.assets || []).filter(item=>item.status==='active');
  const articles=active.filter(item=>item.type==='article');
  const follows=(data.savedLinks || []).filter(item=>item.kind==='author'&&!item.unfollowed);
  const pending=(data.proposals || []).filter(item=>item.status==='pending');
  const clearedAt = data.settings?.profileActivityClearedAt;
  const recent = (data.audit || []).filter(item => item.action !== 'profile.activity.clear' &&
    (!clearedAt || Date.parse(item.createdAt) > Date.parse(clearedAt))).slice(0,6);
  const releaseStage=data.capabilities?.releaseStage ?? 3;
  const items=[['我的账户','#settings','设置'],['模型与 API','#models','管理模型连接'],
    ...(releaseStage>=3?[['已连接应用','#studio?view=mcp','外部 AI 连接']]:[]),
    ...(releaseStage>=2?[['用量与费用','#studio?view=usage','查看使用情况']]:[]),['我的数据','#settings?view=data','导入与导出']];
  return `${header('个人中心','查看你的工作空间与最近活动',false)}
    <section class="panel studio-profile"><span class="workspace-icon" aria-hidden="true">${profile.initial ? escape(profile.initial) : icon(profile.avatarIcon)}</span><div><h2>${escape(profile.name)}</h2>
      <p>${escape(profile.kind)}</p></div></section>
    <div class="studio-metrics studio-profile-counts"><a href="#library"><span>个人资产</span><strong>${active.length}</strong></a><a href="#articles"><span>文章收藏</span><strong>${articles.length}</strong></a><a href="#authors"><span>关注</span><strong>${follows.length}</strong></a><a href="#review"><span>待审</span><strong>${pending.length}</strong></a></div>
    <section class="panel studio-section"><h2>我的账户</h2>${items.map(([title,url,detail])=>`<a class="studio-account-link" href="${url}"><strong>${title}</strong><span>${detail} ${icon('chevron')}</span></a>`).join('')}
      ${data.capabilities?.hosted && !data.capabilities?.guest?'<a class="button button-secondary mt-12" href="/signout-with-chatgpt?return_to=%2F" target="_top">退出登录</a>':''}</section>
    <section class="panel studio-section profile-activity">
      <details><summary>最近活动</summary>${recent.length ? recent.map(item=>`<div class="studio-task-row"><div><strong>${escape((item.imported?'导入记录 · ':'')+item.action)}</strong><p>${escape(when(item.createdAt))}</p></div></div>`).join('') : empty('暂无活动记录。')}</details>
      ${data.capabilities?.guest ? '' : `<button type="button" class="button button-secondary" data-action="clear-profile-activity" aria-label="清理最近活动"${recent.length ? '' : ' disabled'}>一键清理</button>`}
    </section>`;
}

export function mountStudio({root,api,getState,notify = () => {},notifyFor = () => notify}) {
  let view='',tasks=[],rules=[],mcp=null,selectedRule='',result=null,confirm=false,pendingScopes=[],creatingRule=false;
  let filters={query:'',category:'',method:''};
  let clientSecret='',flowStep='capture';
  let usage=null;
  let recentUsageOpen=false;
  let engine=null;
  let cloud=null;
  let native=null;
  let ticket=0, busy=false;
  const container = () => root.querySelector('.studio-page');
  function draw() {
    const host=container();
    if (!host) return;
    const data=getState() || {};
    host.innerHTML = view==='workflow' ? workflowPage(data,tasks,flowStep) :
      view==='capture' && creatingRule ? newRulePage(engine,cloud) :
      view==='capture' && selectedRule ? captureDetail(rules.find(rule=>rule.id===selectedRule),result) :
      view==='capture' ? capturePage(rules,filters,engine,cloud,native) :
      view==='mcp' ? mcpPage(mcp,confirm,pendingScopes,clientSecret) : view==='tools' ? toolsPage(mcp) :
      view==='tasks' ? tasksPage(data,tasks) : view==='usage' ? usagePage(usage,recentUsageOpen) : studioHome(data,tasks);
  }
  async function load(nextView='') {
    view=Object.hasOwn(modes,nextView) && (nextView!=='mcp'||(getState()?.capabilities?.releaseStage??3)>=3) ? nextView : '';
    selectedRule='';result=null;confirm=false;creatingRule=false;
    clientSecret='';
    const index=++ticket;
    if (getState()?.capabilities?.guest) {
      const host=container();
      if (host) host.innerHTML=header('AI Studio','登录后管理个人 AI 能力及任务',false)+
        '<section class="panel studio-section"><p>登录个人空间后可以使用助手、网页采集和外部 AI 连接。</p><a class="button button-primary guest-signin" href="/signin-with-chatgpt" target="_top">登录个人空间</a></section>';
      return;
    }
    const needsTasks=['','workflow','tasks'].includes(view);
    const requests=[];
    if (needsTasks) requests.push(['tasks',api('/api/assistant')]);
    if (view==='capture') requests.push(['rules',api('/api/capture-rules')],['engine',api('/api/crawl-engine').catch(()=>null)],
      ['cloud',api('/api/capture-cloud').catch(()=>null)],['native',api('/api/capture-tools').catch(()=>null)]);
    if (view==='mcp') requests.push(['mcp',api('/api/mcp-access')]);
    if (view==='tools') requests.push(['mcp',api('/api/tools')]);
    if (view==='usage') requests.push(['usage',api('/api/usage')]);
    const responses=await Promise.allSettled(requests.map(([,promise])=>promise));
    if (index!==ticket || !container()) return;
    const failed=[];
    responses.forEach((response,i)=>{
      const name=requests[i][0];
      if (response.status==='rejected') { failed.push(response.reason?.message || '加载失败');return; }
      if (name==='tasks') tasks=Array.isArray(response.value.tasks)?response.value.tasks:[];
      if (name==='rules') rules=Array.isArray(response.value.rules)?response.value.rules:[];
      if (name==='engine') engine=response.value;
      if (name==='cloud') cloud=response.value;
      if (name==='native') native=response.value;
      if (name==='mcp') mcp=response.value;
      if (name==='usage') usage=response.value;
    });
    if (failed.length && ['capture','mcp','tools'].includes(view)) {
      container().innerHTML=header(...modes[view])+`<div class="alert error" role="alert">${escape(failed.join('；'))}</div>`;
      return;
    }
    draw();
    if (failed.length) {
      const warning=document.createElement('div');
      warning.className='alert error';warning.setAttribute('role','alert');warning.textContent=failed.join('；');
      container().prepend(warning);
    }
  }
  async function runOperation(action, notify) {
    if (busy) return;
    busy=true;
    try { await action(); }
    catch (error) { notify(error.message || '操作未完成'); }
    finally { busy=false; }
  }
  root.addEventListener('input',event=>{
    if (event.target.id!=='studio-rule-search') return;
    filters.query=event.target.value;
    const start=event.target.selectionStart;
    draw();
    const replacement=root.querySelector('#studio-rule-search');
    replacement?.focus();
    if (start!==null) replacement?.setSelectionRange(start,start);
  });
  root.addEventListener('change',event=>{
    const notify=notifyFor(event.target);
    const run=action=>runOperation(action,notify);
    if (event.target.id==='studio-engine-fallback') {
      const toggle=event.target;
      if (busy) {toggle.checked=Boolean(engine?.fallback);return;}
      return void run(async()=>{
        toggle.disabled=true;
        try {
          const result=await api('/api/crawl-engine',{method:'PATCH',body:{fallback:toggle.checked}});
          engine={...engine,...result};
        } catch(error) {toggle.checked=Boolean(engine?.fallback);notify(error.message);}
        finally {toggle.disabled=false;}
      });
    }
    if (event.target.id==='studio-rule-category') { filters.category=event.target.value;draw(); }
    if (event.target.id==='studio-rule-method') { filters.method=event.target.value;draw(); }
  });
  root.addEventListener('click',event=>{
    const button=event.target.closest('[data-studio-action]');
    if (!button || !container()) return;
    const notify=notifyFor(button);
    const run=action=>runOperation(action,notify);
    const action=button.dataset.studioAction;
    if(action==='clear-recent-usage') {
      if (!window.confirm('清理最近调用列表？用量统计和账目记录会保留。')) return;
      return void run(async()=>{
        recentUsageOpen=Boolean(root.querySelector('[data-recent-usage]')?.open);
        await api('/api/settings',{method:'PATCH',body:{clearRecentUsage:true}});
        usage={...usage,entries:[]};
        if(view==='usage') {draw();root.querySelector('[data-recent-usage] > summary')?.focus();}
        notify('已清理最近调用');
      });
    }
    if(action==='workflow-step'){
      flowStep=button.dataset.value;draw();
      root.querySelector(`[data-studio-action="workflow-step"][data-value="${CSS.escape(flowStep)}"]`)?.focus({preventScroll:true});
      return;
    }
    if (action==='copy-client-token') return void run(async()=>{
      if(clientSecret){await navigator.clipboard.writeText(clientSecret);notify('凭证已复制');}
    });
    if (action==='hide-client-token') {clientSecret='';draw();return;}
    if (action==='rotate-client' || action==='revoke-client') return void run(async()=>{
      const path='/api/mcp-access/clients/'+encodeURIComponent(button.dataset.id);
      const rotate=action==='rotate-client';
      const response=await api(path,{method:rotate?'PATCH':'DELETE',...(rotate?{body:{rotate:true}}:{})});
      clientSecret=response.token || '';
      mcp=await api('/api/mcp-access');draw();notify(rotate?'凭证已轮换':'授权已撤销');
    });
    if (action==='capture-category') {filters.category=button.dataset.value;draw();return;}
    if (action==='new-rule') {creatingRule=true;draw();return;}
    if (action==='cancel-new-rule') {creatingRule=false;draw();return;}
    if (action==='rule-detail') {selectedRule=button.dataset.id;result=null;draw();return;}
    if (action==='close-rule') {selectedRule='';result=null;draw();return;}
    if (action==='confirm-mcp') {
      const form=root.querySelector('#studio-mcp-form');
      pendingScopes=new FormData(form).getAll('scope');
      confirm=true;draw();return;
    }
    if (action==='cancel-mcp-confirm') {confirm=false;pendingScopes=[];draw();return;}
    if (action==='test-mcp') return void run(async()=>{
      const outcome=await api('/api/mcp-access/test',{method:'POST',body:{}});
      notify(outcome.outcome==='verified'?'连接已验证':'请从客户端连接并调用工具后查看状态。');
      mcp=await api('/api/mcp-access');draw();
    });
    if (action==='revoke-mcp') return void run(async()=>{
      if (!window.confirm('撤销后，外部客户端将无法使用已授权的工具。确认撤销？')) return;
      await api('/api/mcp-access',{method:'DELETE'});mcp=await api('/api/mcp-access');draw();notify('已撤销授权');
    });
    if (action==='toggle-rule') return void run(async()=>{
      await api('/api/capture-rules/'+encodeURIComponent(button.dataset.id),{method:'PATCH',body:{enabled:button.dataset.value==='true'}});
      rules=(await api('/api/capture-rules')).rules;draw();notify('已更新采集能力');
    });
    if (action==='activate-rule') return void run(async()=>{
      await api('/api/capture-rules/'+encodeURIComponent(button.dataset.id)+'/activate',{method:'POST',body:{versionId:button.dataset.value}});
      rules=(await api('/api/capture-rules')).rules;draw();notify('已切换规则版本');
    });
  });
  root.addEventListener('submit',event=>{
    const notify=notifyFor(event.submitter || event.target);
    const run=action=>runOperation(action,notify);
    if (event.target.id==='studio-native-tool-form') {
      event.preventDefault();event.stopPropagation();
      const form=event.target;
      const values=new FormData(form);
      const status=form.querySelector('[role=status]');
      const preview=form.querySelector('pre');
      const button=form.querySelector('[type=submit]');
      return void run(async()=>{
        button.disabled=true;
        status.textContent='正在测试…';
        preview.hidden=true;
        try {
          const output=await api('/api/capture-tools/test',{method:'POST',body:{tool:values.get('tool'),input:values.get('input')}});
          status.textContent=output.engine+' · '+output.durationMs+' ms';
          preview.textContent=JSON.stringify(output.result,null,2);
          preview.hidden=false;
        } catch(error) {status.textContent=error.message;}
        finally {button.disabled=false;}
      });
    }
    if (event.target.id==='studio-cloud-settings' || event.target.id==='studio-cloud-tool-form') {
      event.preventDefault();
      event.stopPropagation();
      const settings=event.target.id==='studio-cloud-settings';
      const values=new FormData(event.target);
      const status=event.target.querySelector('[role=status]');
      const button=event.target.querySelector('[type=submit]');
      return void run(async()=>{
        button.disabled=true;
        status.textContent=settings?'正在保存…':'正在运行…';
        try {
          if(settings) {
            const result=await api('/api/capture-cloud/options',{method:'PATCH',body:{mode:values.get('mode'),
              cloudFallback:values.has('cloudFallback'),monthlyCredits:Number(values.get('monthlyCredits')),taskCredits:Number(values.get('taskCredits'))}});
            cloud={...cloud,...result};
            draw();
            root.querySelector('#studio-cloud-options').open=true;
            root.querySelector('#studio-cloud-status').textContent='设置已保存。';
          } else {
            const result=await api('/api/capture-cloud/tool',{method:'POST',body:{tool:values.get('tool'),
              input:values.get('input'),confirmCredits:values.has('confirmed'),fresh:values.has('fresh')}});
            status.textContent='已返回结果 · '+(result.credits===null?'官方积分未返回':result.credits+' 积分')+
              (result.receipt?' · '+result.receipt:'');
            const preview=root.querySelector('#studio-cloud-tool-preview');
            if(preview) {preview.textContent=result.preview;preview.hidden=false;}
            event.target.elements.confirmed.checked=false;
          }
        } catch(error) {status.textContent=error.message;}
        finally {button.disabled=false;}
      });
    }
    if (event.target.id==='studio-rule-preview') {
      event.preventDefault();
      const values=new FormData(event.target);
      const status=event.target.querySelector('#studio-rule-preview-status');
      const output=event.target.querySelector('#studio-rule-preview-text');
      const button=event.target.querySelector('button');
      return void run(async()=>{
        button.disabled=true;
        status.textContent='正在生成并测试…';
        output.hidden=true;
        try {
          const cloud=values.has('cloud');
          const data=await api('/api/capture-rules/preview',{method:'POST',body:{url:values.get('url'),reason:values.get('reason'),
            fields:values.getAll('fields'),engine:cloud?'cloud':'crawl4ai',confirmCredits:cloud}});
          status.textContent=(data.check.ok?'测试通过。检查下方规则后可保存。':data.check.reason)+
            (cloud?' · '+(data.credits===null?'官方积分未返回':data.credits+' 积分'):'');
          if (data.preview) {
            const pending=captureFields.filter(([name])=>data.preview.coverage?.[name]===false).map(([,label])=>label);
            output.textContent=(pending.length?'未获取 '+pending.join('、')+'\n\n':'')+data.preview.text;
            output.hidden=false;
          }
          const form=root.querySelector('#studio-new-rule');
          if (form && data.rule) {
            const website=new URL(values.get('url'));
            form.elements.namedItem('domain').value=website.hostname;
            form.elements.namedItem('pathPrefix').value=website.pathname.replace(/[^/]+$/, '') || '/';
            for (const [name,value] of Object.entries(data.rule)) form.elements.namedItem(name).value=value;
            form.dataset.generated='true';
          }
        } catch(error) {status.textContent=error.message;}
        finally {button.disabled=false;}
      });
    }
    if (event.target.id==='studio-engine-test') {
      event.preventDefault();
      const button=event.target.querySelector('button');
      const status=root.querySelector('#studio-engine-result');
      const url=new FormData(event.target).get('url');
      return void run(async()=>{
        button.disabled=true;
        status.textContent='正在测试采集…';
        try {
          const output=await api('/api/crawl-engine/test',{method:'POST',body:{url}});
          engine={...engine,lastTest:output};
          status.textContent=(output.ok ? output.title+' · '+output.textLength+' 字' : output.reason)+' · '+output.durationMs+' ms';
        } catch (error) { status.textContent=error.message; }
        finally { button.disabled=false; }
      });
    }
    if (!container()) return;
    if (event.target.id==='studio-usage-range') {
      event.preventDefault();
      event.stopPropagation();
      const values=new FormData(event.target);
      const query=new URLSearchParams({month:values.get('month'),provider:values.get('provider')});
      return void run(async()=>{usage=await api('/api/usage?'+query);draw();});
    }
    if (event.target.id==='studio-new-client' || event.target.matches('.studio-client-form')) {
      event.preventDefault();
      event.stopPropagation();
      const values=new FormData(event.target);
      const clientId=event.target.dataset.clientId;
      const body={scopes:values.getAll('scope')};
      if(!clientId){body.title=values.get('title');body.days=Number(values.get('days'));}
      return void run(async()=>{
        const response=await api('/api/mcp-access/clients'+(clientId?'/'+encodeURIComponent(clientId):''),{method:clientId?'PATCH':'POST',body});
        clientSecret=response.token || '';
        mcp=await api('/api/mcp-access');draw();notify(clientId?'权限已更新':'客户端已授权');
      });
    }
    if (event.target.id==='studio-rule-test') {
      event.preventDefault();
      event.stopPropagation();
      const values=new FormData(event.target);
      const url=values.get('url'),versionId=values.get('versionId');
      return void run(async()=>{
        const submit=event.target.querySelector('[type=submit]');submit.disabled=true;
        try {
          const response=await api('/api/capture-rules/'+encodeURIComponent(selectedRule)+'/test',{method:'POST',body:{url,versionId}});
          result={success:response.record.ok,message:response.record.reason || (response.record.ok?'测试通过':'测试未通过'),
            title:response.preview?.title,text:response.preview?.text,images:response.preview?.media};
        }
        finally { submit.disabled=false; }
        rules=(await api('/api/capture-rules')).rules;draw();
      });
    }
    if (event.target.id==='studio-rule-repair') {
      event.preventDefault();
      event.stopPropagation();
      const values=new FormData(event.target);
      return void run(async()=>{
        const submit=event.target.querySelector('[type=submit]');submit.disabled=true;
        try { await api('/api/capture-rules/'+encodeURIComponent(selectedRule)+'/repair',{method:'POST',body:{url:values.get('url'),reason:values.get('reason')}}); }
        finally { submit.disabled=false; }
        rules=(await api('/api/capture-rules')).rules;draw();notify('候选规则已生成，请测试');
      });
    }
    if (event.target.id==='studio-new-rule') {
      event.preventDefault();
      event.stopPropagation();
      const values=new FormData(event.target);
      const body={name:values.get('name'),domain:values.get('domain'),pathPrefix:values.get('pathPrefix'),category:values.get('category'),
        generated:event.target.dataset.generated==='true',
        rule:Object.fromEntries(['contentSelector','titleSelector','authorSelector','dateSelector'].map(key=>[key,values.get(key)]))};
      if (values.get('engine')) body.rule.engine=values.get('engine');
      return void run(async()=>{
        const created=await api('/api/capture-rules',{method:'POST',body});
        rules=(await api('/api/capture-rules')).rules;creatingRule=false;selectedRule=created.id;draw();notify('规则已保存，请测试');
      });
    }
    if (event.target.id==='studio-mcp-form') {
      event.preventDefault();
      event.stopPropagation();
      if (!confirm) return;
      const scopes=new FormData(event.target).getAll('scope');
      return void run(async()=>{await api('/api/mcp-access',{method:'PATCH',body:{scopes}});mcp=await api('/api/mcp-access');confirm=false;draw();notify('权限已更新');});
    }
  });
  return {load};
}
