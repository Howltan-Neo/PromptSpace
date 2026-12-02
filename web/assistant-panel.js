import { renderAssistantText } from './assistant-text.js';
import {createReplyReveal,readReplyEvents} from './assistant-reveal.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const $ = (selector, root) => root.querySelector(selector);
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const labels = {queued:'等待处理',running:'正在处理',done:'已完成',failed:'处理失败',cancelled:'已取消'};
const stepLabels = {running:'进行中',completed:'完成',failed:'失败'};
const stepNames = {
  intent:'理解需求', search:'检索资料', model:'整理回答', capture:'读取资料',
  tools:'使用工具', reply:'生成回答', analysis:'分析资料', proposal:'生成提案', review:'审查内容',
};
const ACTIVE = new Set(['queued','running']);
const internalStep = /^(?:理解需求|判断下一步|生成回答|整理回答|intent|model|reply)$/;
const hasToolSteps = task => (task.steps || []).some(step=>!internalStep.test(step.name)) ||
  Boolean(task.result?.sources?.length || references(task.result).length);

function time(value) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
}

function references(result) {
  return (Array.isArray(result?.links) ? result.links : []).filter(link=>
    typeof link?.href==='string' && /^#[a-z][a-z0-9-]*(?:\?[^\s]*)?$/i.test(link.href) &&
    typeof link.label==='string');
}

function publicSource(source) {
  if (typeof source?.title !== 'string' || typeof source.url !== 'string') return false;
  try {
    const url = new URL(source.url);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

function taskDetails(task) {
  const steps = Array.isArray(task.steps) ? task.steps : [];
  const links = references(task.result);
  const reviews = links.filter(link=>link.href.startsWith('#review?proposal='));
  const otherLinks = links.filter(link=>!reviews.includes(link));
  const sources = (Array.isArray(task.result?.sources) ? task.result.sources : []).filter(publicSource).slice(0,8);
  const running = ACTIVE.has(task.state);
  const toolSteps = steps.filter(step=>!internalStep.test(step.name));
  if (!running && !toolSteps.length && !links.length && !sources.length && !task.error && !task.partialReply) return '';
  const current = steps.findLast(step=>step.status==='running');
  const status = running ? (task.partialReply ? '正在回复' : current?.name || (task.state==='queued'?'正在等待处理':'正在生成回复')) :
    task.state==='cancelled' ? (toolSteps.length ? '任务已取消' : '已停止生成') :
    task.error ? labels[task.state] : sources.length ? `已检索 ${sources.length} 个公开来源` : toolSteps.at(-1)?.name || '';
  return `<div class="assistant-task" data-assistant-task-id="${escape(task.id)}" tabindex="-1">
    ${status ? `<p class="assistant-task-state">${running ? '<span class="assistant-running"></span>' : ''}${escape(status)}</p>` : ''}
    ${running ? `<div class="assistant-message-text" data-assistant-draft="${escape(task.id)}" hidden></div>` : task.partialReply ? `<div class="assistant-message-text">${renderAssistantText(task.partialReply)}</div>` : ''}
    ${task.error && task.state!=='cancelled' ? `<p class="assistant-task-error">${escape(task.error)}</p>` : ''}
    ${toolSteps.length || task.error && steps.length ? `<details><summary>运行详情</summary><ol>${steps.map(step=>
      `<li><span>${escape(stepNames[step.name] || step.name)}</span><span>${escape(stepLabels[step.status] || step.status)}${Number.isFinite(step.elapsedMs)?' · '+escape((step.elapsedMs/1000).toFixed(1))+' 秒':''}</span></li>`).join('')}</ol>
      ${task.model || task.usage ? `<details class="assistant-advanced"><summary>模型和用量</summary>
        ${task.model ? `<p>模型 · ${escape(task.model)}</p>` : ''}
        ${Number.isFinite(task.usage?.total_tokens) ? `<p>Token · ${escape(task.usage.total_tokens)}</p>` : ''}<p>费用 · 未知</p></details>` : ''}
      </details>` : ''}
    ${sources.length ? `<section class="assistant-sources" aria-label="研究来源"><h4>相关资料</h4><ul>${sources.map(source=>`<li><a href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">${escape(source.title)} <span aria-hidden="true">↗</span></a>${source.snippet ? `<p>${escape(String(source.snippet).slice(0,220))}</p>` : ''}</li>`).join('')}</ul></section>` : ''}
    ${reviews.length ? `<section class="assistant-review"><strong>审查提案</strong><p>在审查中心核对变更后，可选择接受或拒绝。</p><div class="assistant-result-links">${reviews.map(resultLink).join('')}</div></section>` : ''}
    ${otherLinks.length ? `<div class="assistant-result-links">${otherLinks.map(resultLink).join('')}</div>` : ''}
  </div>`;
}

function resultLink(link) {
  return `<a class="button button-secondary" href="${escape(link.href)}">${escape(link.label)}</a>`;
}

function activeModel(data) {
  return data?.modelConnection?.model || data?.modelConnections?.find(item=>item.active)?.model || data?.capabilities?.modelName || '';
}

/**
 * The parent owns the root, the API transport and top-bar trigger.
 * Context is a scoped resource reference {type,id}; no page content is copied here.
 */
export function mountAssistantPanel({root, api, getState, navigate, onChange = () => {}}) {
  let open = false, teachingPreview = false;
  let initialized = false;
  let initialization;
  let disposed = false;
  let busy = false;
  let conversations = [];
  let conversationId = '';
  let messages = [];
  let tasks = [];
  let allTasks = [];
  let notifications = [];
  let context = null;
  let chosenModel = '';
  let renameId = '';
  let deleteId = '';
  const removedConversations = new Set();
  const pendingDeletions = new Set();
  let pageContext = null;
  const scrollPositions = new Map();
  const renderedRows = new Map();
  const markdownCache = new Map();
  const liveText = new Map();
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  let revealId;
  let followReveal=true;
  let timer;
  let generation = 0;
  const drafts = new Map();
  const attachmentDrafts = new Map();
  const pendingMessages = new Map();
  const sending = new Set();
  const foregroundRuns = new Set();
  const liveRuns=new Set();
  const lifecycle = new AbortController();
  const sendMode = () => getState()?.settings?.assistantSendMode === 'ctrl-enter' ? 'ctrl-enter' : 'enter';
  let savingSendMode = false;
  const widthKey = 'promptspace-assistant-width';
  let width = 400;
  try { width = Math.max(320,Math.min(600,Number(localStorage.getItem(widthKey)) || 400)); } catch {}

  root.classList.add('assistant-panel');
  root.hidden = true;
  root.setAttribute('aria-label','AI 助手');
  root.innerHTML = `<div class="assistant-resizer" role="separator" tabindex="0" aria-label="调整助手面板宽度" title="拖动调整宽度" aria-orientation="vertical" aria-valuemin="320" aria-valuemax="600" aria-valuenow="${width}"></div>
    <div class="assistant-shell">
      <header class="assistant-header"><div class="assistant-identity"><h2>AI 助手</h2><p data-assistant-model></p></div>
        <p class="assistant-current-title"></p>
        <div class="assistant-header-actions">
          <button class="icon-button" type="button" data-assistant-action="history" aria-controls="assistant-history" aria-expanded="false" aria-label="历史对话">${icon('history')}</button>
          <button class="icon-button" type="button" data-assistant-action="new" aria-label="新建对话">${icon('plus')}</button>
          <button class="icon-button" type="button" data-assistant-action="rename" aria-label="重命名当前对话">${icon('edit')}</button>
          <button class="icon-button" type="button" data-assistant-action="fullscreen" aria-label="全屏对话" aria-pressed="false" title="全屏对话"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5"/></svg></button>
          <button class="icon-button" type="button" data-assistant-action="close" aria-label="收起 AI 助手">${icon('close')}</button>
        </div></header>
      <section id="assistant-history" class="assistant-history" aria-label="历史对话" hidden>
        <input type="search" class="assistant-history-search" aria-label="搜索对话" placeholder="搜索历史对话">
        <div class="assistant-history-list"></div>
      </section>
      <form class="assistant-rename" hidden><label for="assistant-title">对话名称</label><input id="assistant-title" name="title" maxlength="120" required>
        <button class="button button-primary" type="submit">保存</button><button class="button button-secondary" type="button" data-assistant-action="cancel-rename">取消</button>
        <button class="button button-secondary" type="button" data-assistant-action="auto-title" hidden>重试自动命名</button></form>
      <dialog class="assistant-delete" aria-labelledby="assistant-delete-title" aria-describedby="assistant-delete-description">
        <button class="icon-button assistant-delete-close" type="button" data-assistant-action="cancel-delete" aria-label="关闭确认弹窗">${icon('close')}</button>
        <h3 id="assistant-delete-title">删除这条对话？</h3>
        <p id="assistant-delete-description">「<strong data-delete-name></strong>」及其中的消息将被永久删除，删除后无法恢复。</p>
        <div class="assistant-delete-actions"><button class="button button-secondary" type="button" data-assistant-action="cancel-delete" autofocus>取消</button>
        <button class="button assistant-delete-confirm" type="button" data-assistant-action="confirm-delete">删除</button></div>
      </dialog>
      <div class="assistant-transcript">
        <div class="assistant-messages" role="log" aria-label="对话消息" aria-live="polite" aria-relevant="additions" tabindex="0"></div>
        <button class="assistant-jump icon-button" type="button" data-assistant-action="latest" aria-label="返回最新消息" hidden>${icon('arrow')}</button>
      </div>
      <div class="assistant-error" role="alert" hidden></div>
      <form class="assistant-compose"><div class="assistant-composer-surface">
        <div class="assistant-context" hidden></div>
        <div class="assistant-attachment-list" aria-live="polite"></div>
        <textarea id="assistant-input" name="text" rows="1" maxlength="8000" data-teach-target="assistant-input" aria-label="消息" placeholder="询问 AI 助手，或粘贴链接…"></textarea>
        <div class="assistant-compose-actions"><div class="assistant-compose-left">
          <details class="assistant-attachment-menu"><summary aria-label="添加内容">${icon('plus')}</summary>
            <div><button type="button" data-assistant-action="choose-file">${icon('folder')}添加文本附件</button>
            <button type="button" data-assistant-action="quote-page" hidden>${icon('link')}引用当前页面</button></div></details>
          <input id="assistant-files" type="file" multiple accept=".txt,.md,.json,.csv,text/plain,text/markdown" hidden>
          </div><div class="assistant-compose-right">
          <span class="assistant-model-inline"></span>
          <details class="assistant-send-menu"><summary aria-label="选择发送快捷键">${icon('keyboard')}</summary>
            <div role="group" aria-label="发送快捷键">
              <button type="button" data-assistant-action="send-mode" data-mode="enter">按 Enter 发送 <span></span></button>
              <button type="button" data-assistant-action="send-mode" data-mode="ctrl-enter">按 Ctrl + Enter 发送 <span></span></button>
            </div></details>
          <button class="assistant-send" type="button" data-assistant-action="cancel" aria-label="停止生成" hidden>${icon('stop')}</button>
          <button class="assistant-send" type="submit" aria-label="发送">${icon('arrow')}</button>
        </div></div></div>
        <p class="assistant-key-hint" aria-hidden="true"></p>
      </form>
    </div>`;

  const messagesNode = $('.assistant-messages',root);
  const input = $('#assistant-input',root);
  const files = $('#assistant-files',root);
  const history = $('#assistant-history',root);
  const historySearch = $('.assistant-history-search',root);
  const composer = $('.assistant-compose',root);
  const submit = $('[type="submit"]',composer);
  const resizer = $('.assistant-resizer',root);
  const errorNode = $('.assistant-error',root);
  const renameForm = $('.assistant-rename',root);
  const deletePanel = $('.assistant-delete',root);
  const fullscreenButton = $('[data-assistant-action="fullscreen"]',root);
  const viewport = window.visualViewport;

  function syncViewport() {
    if (!open || !viewport) return;
    const pinned=nearBottom();
    const resizing=viewport.scale===1 && viewport.height>0;
    root.style.setProperty('--assistant-viewport-height',resizing ? viewport.height+'px' : '100dvh');
    root.style.setProperty('--assistant-viewport-top',resizing ? viewport.offsetTop+'px' : '0px');
    root.toggleAttribute('data-keyboard',resizing && innerHeight-viewport.height>100);
    if (pinned) messagesNode.scrollTop=messagesNode.scrollHeight;
    updateJump();
  }

  function setFullscreen(value) {
    root.toggleAttribute('data-fullscreen',value);
    document.body.classList.toggle('assistant-fullscreen',value);
    fullscreenButton.setAttribute('aria-pressed',String(value));
    fullscreenButton.setAttribute('aria-label',value ? '退出全屏' : '全屏对话');
    fullscreenButton.querySelector('path').setAttribute('d',value
      ? 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5'
      : 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5');
    fullscreenButton.title=fullscreenButton.getAttribute('aria-label');
    syncViewport();
  }

  viewport?.addEventListener('resize',syncViewport,{signal:lifecycle.signal});
  viewport?.addEventListener('scroll',syncViewport,{passive:true,signal:lifecycle.signal});
  window.addEventListener('resize',syncViewport,{passive:true,signal:lifecycle.signal});

  function saveWidth() {
    try { localStorage.setItem(widthKey,String(width)); } catch {}
  }

  function setWidth(value, persist = true) {
    width = Math.max(320,Math.min(600,Math.round(value)));
    document.body.style.setProperty('--assistant-panel-width',width+'px');
    resizer.setAttribute('aria-valuenow',String(width));
    if (persist) saveWidth();
    window.dispatchEvent(new Event('resize'));
  }
  setWidth(width);

  function report(error) {
    errorNode.textContent = error?.message || String(error);
    errorNode.hidden = !errorNode.textContent;
  }

  function snapshot() {
    const unreadItems = notifications.filter(item => !item.readAt);
    const taskById = new Map(allTasks.map(task => [task.id, task]));
    const latestTask = new Map();
    for (const task of allTasks) {
      if (!latestTask.has(task.conversationId)) latestTask.set(task.conversationId, task);
    }
    return {
      open, conversationId, context,
      running: allTasks.filter(task => ACTIVE.has(task.state)).length,
      unread: unreadItems.length,
      failed: [...latestTask.values()].filter(task => task.state === 'failed').length,
      completed: allTasks.filter(task => task.state === 'done').length,
      notifications: unreadItems.map(item => {
        const task = taskById.get(item.taskId);
        const review = references(task?.result).some(link=>link.href.startsWith('#review?proposal='));
        const type = task?.state==='failed' ? 'failure' : review ? 'approval' :
          task?.state==='done' && hasToolSteps(task) ? 'completion' : 'reply';
        const body = type === 'failure' ? task.error : task?.result?.text;
        return {
          id: item.id, type, title: review ? '助手提案待审查' : type==='reply' ? '助手有新回复' : item.title,
          body: body && (body.length > 116 ? body.slice(0, 115) + '…' : body),
          actions: [
            { id: 'open', label: type === 'failure' ? '查看任务和重试选项' : '查看对话' },
            ...references(task?.result).slice(0, 2).map((link, index) => ({ id: 'link-' + index, label: link.label })),
          ],
        };
      }),
    };
  }

  function notify() { onChange(snapshot()); }
  function currentTask() { return tasks.slice().reverse().find(task=>ACTIVE.has(task.state)) ?? tasks.at(-1); }
  function saveDraft() { drafts.set(conversationId,input.value); }
  function attachmentsFor(id = conversationId) {
    if (!attachmentDrafts.has(id)) attachmentDrafts.set(id,[]);
    return attachmentDrafts.get(id);
  }
  function nearBottom() {
    return messagesNode.scrollHeight - messagesNode.scrollTop - messagesNode.clientHeight < 80;
  }
  function resizeInput() {
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
  }
  function updateComposer() {
    const guest = Boolean(getState()?.capabilities?.guest);
    submit.disabled = guest || busy || sending.has(conversationId) || removedConversations.has(conversationId) ||
      (!input.value.trim() && !attachmentsFor().length) ||
      attachmentsFor().some(file=>file.status!=='ready');
    resizeInput();
  }
  function updateJump() {
    $('[data-assistant-action="latest"]',root).hidden = nearBottom();
  }
  function setHistory(visible) {
    history.hidden = !visible;
    for (const button of root.querySelectorAll('[data-assistant-action="history"]')) button.setAttribute('aria-expanded',String(visible));
    if (visible) {
      renderHistory();
      historySearch.focus();
    }
  }
  function renderHistory() {
    const query = historySearch.value.trim().toLocaleLowerCase();
    const today = new Date().toDateString();
    const groups = new Map();
    for (const item of conversations) {
      if (removedConversations.has(item.id)) continue;
      if (!(item.title || '新对话').toLocaleLowerCase().includes(query)) continue;
      const day = new Date(item.updatedAt || item.createdAt).toDateString() === today ? '今天' : '较早';
      if (!groups.has(day)) groups.set(day,[]);
      groups.get(day).push(item);
    }
    const list = $('.assistant-history-list',history);
    const markup = [...groups].map(([name,items])=>`<section><h3>${name}</h3>${items.map(item=>{
      const id=escape(item.id), title=escape(item.title || '新对话');
      return `<div class="assistant-history-row"><button class="assistant-history-name" type="button" data-assistant-action="conversation" data-id="${id}" title="${title}"${item.id===conversationId?' aria-current="true"':''}>${title}</button>
        <button class="icon-button" type="button" data-assistant-action="rename" data-id="${id}" aria-label="重命名 ${title}" title="重命名">${icon('edit')}</button>
        <button class="icon-button" type="button" data-assistant-action="delete" data-id="${id}" aria-label="删除 ${title}" title="删除">${icon('trash')}</button></div>`;
    }).join('')}</section>`).join('') ||
      `<p>${query?'没有匹配的对话':'暂无历史对话'}</p>`;
    if (list.dataset.content!==markup) {
      list.innerHTML=markup;
      list.dataset.content=markup;
    }
  }

  function renderAttachments() {
    const list = $('.assistant-attachment-list',root);
    const markup = attachmentsFor().map(file=>`
      <div class="assistant-attachment-item">${icon('nav-articles')}<span><strong>${escape(file.name)}</strong>
      <small>${escape(file.type || '文本')} · ${Math.max(1,Math.ceil(file.file.size/1024))} KB · ${escape(file.status === 'ready' ? '已准备' : file.status === 'reading' ? '正在读取' : file.error)}</small></span>
      ${file.status === 'failed' ? `<button type="button" data-assistant-action="retry-file" data-file="${escape(file.id)}">重试</button>` : ''}
      <button type="button" data-assistant-action="remove-file" data-file="${escape(file.id)}" aria-label="移除 ${escape(file.name)}">×</button></div>`).join('');
    if (list.dataset.content!==markup) {
      list.innerHTML=markup;
      list.dataset.content=markup;
    }
    updateComposer();
  }

  async function prepareFile(item, owner) {
    item.status='reading';
    item.error='';
    if (owner===conversationId) renderAttachments();
    try {
      if (item.file.size>64000) throw new Error('文件超过 64 KB');
      if (!/\.(txt|md|json|csv)$/i.test(item.name) &&
          !['text/plain','text/markdown','text/csv','application/json'].includes(item.type)) throw new Error('请使用文本文件');
      const text=await item.file.text();
      if (!text.trim() || text.length>16000) throw new Error('附件为空或超过 16,000 字');
      item.text=text;
      item.status='ready';
    } catch(error) {
      item.status='failed';
      item.error=error?.message || '读取失败';
    }
    if (owner===conversationId) renderAttachments();
  }

  function render({scroll=false,immediate=false}={}) {
    const follow = scroll || nearBottom();
    const previousScroll = messagesNode.scrollTop;
    const data = getState();
    const guest = Boolean(data?.capabilities?.guest);
    const model = activeModel(data);
    const connections=data?.modelConnections ?? [];
    if (!connections.some(item=>item.id===chosenModel)) chosenModel='';
    const providers = new Map();
    for (const item of connections) {
      const provider = item.provider || item.supplier || '已保存连接';
      if (!providers.has(provider)) providers.set(provider,[]);
      providers.get(provider).push(item);
    }
    const modelNode = $('.assistant-model-inline',root);
    const modelMarkup = connections.length ? `<select id="assistant-model-choice" aria-label="为本次任务选择模型">
      <option value="">${escape(model || '使用当前连接')}${model ? '（当前连接）' : ''}</option>${[...providers].map(([provider,items])=>`<optgroup label="${escape(provider)}">${items.map(item=>`<option value="${escape(item.id)}">${escape(item.model)}</option>`).join('')}</optgroup>`).join('')}</select>` :
      model ? escape(model) : '<a href="#models">配置模型</a>';
    if (modelNode.dataset.markup!==modelMarkup) {
      modelNode.innerHTML=modelMarkup;
      modelNode.dataset.markup=modelMarkup;
    }
    const modelSelect=$('select',modelNode);
    if (modelSelect && modelSelect.value!==chosenModel) modelSelect.value=chosenModel;
    const selected = conversations.find(item=>item.id===conversationId);
    $('[data-assistant-model]',root).textContent = model ? '当前模型 · '+model : '尚未选择模型连接';
    $('[data-assistant-action="history"]',root).title = selected?.title || '历史对话';
    if (!history.hidden) renderHistory();
    const titleNode = $('.assistant-current-title',root);
    titleNode.textContent = titleNode.title = selected?.title || '新对话';
    $('.assistant-header [data-assistant-action="rename"]',root).disabled = !selected || guest || busy || removedConversations.has(conversationId);
    $('[data-assistant-action="auto-title"]',root).hidden = renameId!==conversationId || selected?.title!=='新对话' ||
      selected.titleMode==='manual' || !messages.some(item=>item.role==='user');
    $('[data-assistant-action="new"]',root).disabled = guest || busy || sending.has('');
    const active = tasks.find(task=>ACTIVE.has(task.state));
    const last = currentTask();
    const taskNodes = tasks.map((task,index)=>({task,index}));
    const serverIds = new Set(messages.map(message=>message.clientMessageId).filter(Boolean));
    const optimistic = [...pendingMessages.values()].filter(item=>item.conversationId===conversationId && !serverIds.has(item.clientMessageId));
    const rendered = [...messages,...optimistic].map(message=>{
      const relevant = message.taskId ? taskNodes.find(entry=>entry.task.id===message.taskId) :
        message.role==='assistant' ? taskNodes.find(entry=>entry.task.result?.text && entry.task.result.text===message.text) : null;
      if (relevant) relevant.used = true;
      const user = message.role==='user';
      const key = message.clientMessageId || message.id;
      const taskFocus = relevant ? ` data-assistant-reply-task="${escape(relevant.task.id)}" tabindex="-1"` : '';
      return [key, `<article class="assistant-message ${user?'is-user':'is-assistant'}"${taskFocus} aria-label="${user?'你的消息':'助手回复'}">
        <div class="assistant-message-text">${user ? escape(message.text) : finalMarkdown(key,message.text)}</div>
        ${message.attachments?.length ? `<p class="assistant-attachment-receipt small">${escape(message.attachments.map(file=>typeof file==='string' ? file : file.name).join('、'))}</p>` : ''}
        ${message.pendingStatus ? `<div class="assistant-pending" role="status">${message.pendingStatus==='sending' ? '正在发送…' : escape(message.error || '发送失败')}
          ${message.pendingStatus==='failed' ? `<button type="button" data-assistant-action="retry-message" data-message="${escape(message.clientMessageId)}">重试发送</button>
            <button type="button" data-assistant-action="restore-message" data-message="${escape(message.clientMessageId)}">恢复到输入框</button>
            <button type="button" data-assistant-action="remove-pending" data-message="${escape(message.clientMessageId)}">移除</button>` : ''}</div>` : ''}
        ${relevant ? taskDetails(relevant.task) : ''}
        ${message.text ? `<div class="assistant-message-actions">
          <button class="icon-button" type="button" data-assistant-action="copy-message" data-message="${escape(key)}" aria-label="复制消息" title="复制消息">${icon('copy')}</button>
          ${user && !message.pendingStatus ? `<button class="icon-button" type="button" data-assistant-action="edit-message" data-message="${escape(key)}" aria-label="改写为新消息" title="改写为新消息">${icon('edit')}</button>` : ''}
          ${!user && relevant && relevant.task===last && !active && !hasToolSteps(last) ? `<button class="icon-button" type="button" data-assistant-action="regenerate" data-task="${escape(last.id)}" aria-label="再生成一条回复" title="再生成一条回复">${icon('history')}</button>` : ''}
          <time datetime="${escape(message.createdAt)}">${escape(time(message.createdAt))}</time>
        </div>` : ''}
      </article>`];
    });
    const orphaned = taskNodes.filter(entry=>!entry.used && (ACTIVE.has(entry.task.state) || entry.task.error))
      .map(({task})=>['task:'+task.id,`<article class="assistant-message is-assistant">${taskDetails(task)}
        ${['failed','cancelled'].includes(task.state) && task===last && !active ? '<button class="assistant-task-retry" type="button" data-assistant-action="retry">重试任务</button>' : ''}</article>`]);
    const rows = guest ?
      [['guest','<div class="assistant-welcome"><h3>登录后使用 AI 助手</h3><p>在个人空间中检索和整理你的资料。</p><a class="button button-primary guest-signin" href="/signin-with-chatgpt" target="_top">登录个人空间</a></div>']] :
      rendered.length || orphaned.length ? [...rendered,...orphaned] :
        [['welcome','<div class="assistant-welcome"><span class="assistant-brand" aria-hidden="true">'+icon('spark')+'</span><h3>今天想查什么？</h3><p>搜索个人资料、研究公开来源，或粘贴一个链接。</p></div>']];
    const live = new Set(rows.map(([id])=>id));
    for (const id of markdownCache.keys()) if(!live.has(id)) markdownCache.delete(id);
    for (const [id,row] of renderedRows) {
      if (!live.has(id)) { row.node.remove(); renderedRows.delete(id); }
    }
    let next = messagesNode.firstElementChild;
    for (const [id,markup] of rows) {
      let row = renderedRows.get(id);
      if (!row) {
        row = {node:document.createElement('div'),markup:''};
        renderedRows.set(id,row);
      }
      if (row.markup!==markup) {
        const details = [...row.node.querySelectorAll('details')].map(node=>node.open);
        const focused = [...row.node.querySelectorAll('button, summary, a')].indexOf(document.activeElement);
        row.node.innerHTML=markup;
        row.markup=markup;
        row.node.querySelectorAll('details').forEach((node,index)=>{node.open=Boolean(details[index]);});
        if (focused>=0) row.node.querySelectorAll('button, summary, a')[focused]?.focus({preventScroll:true});
      }
      if (row.node!==next) messagesNode.insertBefore(row.node,next);
      next=row.node.nextElementSibling;
    }
    followReveal=follow;
    syncReveal(active,immediate);
    messagesNode.scrollTop = follow ? messagesNode.scrollHeight : previousScroll;
    updateJump();
    const contextNode = $('.assistant-context',root);
    contextNode.hidden = !context;
    contextNode.innerHTML = context ? `<span>当前页面 · ${escape(context.label || ({asset:'资产',article:'文章',collection:'合集',source:'来源'}[context.type] || '资料'))}</span><button type="button" data-assistant-action="clear-context" aria-label="移除页面上下文">×</button>` : '';
    const isSending = sending.has(conversationId);
    input.disabled = guest;
    submit.hidden = Boolean(active);
    files.disabled = guest || busy || isSending;
    $('[data-assistant-action="choose-file"]',root).disabled=files.disabled;
    $('[data-assistant-action="quote-page"]',root).hidden=guest || !pageContext || Boolean(context);
    for (const option of root.querySelectorAll('[data-assistant-action="send-mode"]')) {
      const selectedMode=option.dataset.mode===sendMode();
      option.disabled=guest || savingSendMode;
      option.setAttribute('aria-pressed',String(selectedMode));
      $('span',option).textContent=selectedMode ? '✓' : '';
    }
    renderAttachments();
    $('.assistant-key-hint',root).textContent = sendMode()==='enter' ? 'Enter 发送 · Shift + Enter 换行' :
      (navigator.platform.includes('Mac') ? '⌘ + Enter 发送 · Enter 换行' : 'Ctrl + Enter 发送 · Enter 换行');
    const cancel = $('[data-assistant-action="cancel"]',root);
    cancel.hidden = !active;
    cancel.disabled = busy;
    cancel.title = active && hasToolSteps(active) ? '取消任务' : '停止生成';
    cancel.setAttribute('aria-label',cancel.title);
    notify();
  }

  function finalMarkdown(id,text) {
    const cached=markdownCache.get(id);
    if(cached?.text===text) return cached.html;
    const html=renderAssistantText(text);
    markdownCache.set(id,{text,html});
    return html;
  }

  const replyReveal=createReplyReveal({
    canAnimate:()=>open && !document.hidden && !reducedMotion.matches,
    onPaint:()=>{if(followReveal && open)messagesNode.scrollTop=messagesNode.scrollHeight;},
  });

  function syncReveal(task, immediate=false) {
    if(!open) return;
    if(task?.id!==revealId) {
      replyReveal.attach(null);
      replyReveal.push('');
      revealId=task?.id;
      immediate ||= Boolean(task?.partialReply || liveText.get(task?.id));
    }
    if(!task) return;
    replyReveal.attach(root.querySelector(`[data-assistant-draft="${CSS.escape(task.id)}"]`));
    const live=liveText.get(task.id);
    const stored=task.partialReply ?? '';
    replyReveal.push(live===undefined || stored.startsWith(live) && stored.length>live.length ? stored : live,immediate);
  }

  async function fetchSummary({selectInitial=false}={}) {
    const value = await api('/api/assistant',{signal:AbortSignal.timeout(15000)});
    const stillPresent=id=>!removedConversations.has(id) || pendingDeletions.has(id);
    conversations = (value.conversations || []).filter(item=>stillPresent(item.id));
    notifications = (value.notifications || []).filter(item=>stillPresent(item.conversationId));
    allTasks = (value.tasks || []).filter(item=>stillPresent(item.conversationId));
    if (selectInitial && !conversationId && conversations.length && !sending.has('') &&
        !input.value.trim() && !attachmentsFor('').length) conversationId = conversations[0].id;
    return value;
  }

  async function fetchConversation(id = conversationId, {scroll=false,immediate=false}={}) {
    if (!id) { messages=[]; tasks=[]; render({scroll}); return; }
    const ticket = ++generation;
    const value = await api('/api/assistant/'+encodeURIComponent(id),{signal:AbortSignal.timeout(15000)});
    if (ticket!==generation || id!==conversationId || disposed) return;
    messages = Array.isArray(value.messages) ? value.messages : [];
    tasks = Array.isArray(value.tasks) ? value.tasks : [];
    if (value.conversation) {
      const index = conversations.findIndex(item=>item.id===id);
      if (index>=0) conversations[index] = value.conversation;
      else conversations.unshift(value.conversation);
    }
    render({scroll,immediate});
    schedulePoll();
  }

  function startForeground(task) {
    if (task.state!=='queued' || !task.foreground || foregroundRuns.has(task.id)) return;
    foregroundRuns.add(task.id);
    void api('/api/assistant/'+encodeURIComponent(task.conversationId)+'/run',{
      method:'POST',body:{taskId:task.id,live:true},stream:true,signal:lifecycle.signal,
    }).then(async response=>{
      if(response instanceof Response && response.body) {
        liveRuns.add(task.id);
        await readReplyEvents(response.body,event=>{
          if(event.type==='text' && typeof event.text==='string') {
            const previous=liveText.get(task.id) ?? '';
            if(event.offset!==0 && event.offset!==previous.length) return;
            liveText.set(task.id,(event.offset?previous:'')+event.text);
            const current=open && task.conversationId===conversationId && tasks.find(item=>item.id===task.id && ACTIVE.has(item.state));
            if(current) {
              const stateNode=root.querySelector(`[data-assistant-task-id="${CSS.escape(task.id)}"] .assistant-task-state`);
              if(stateNode && event.text && stateNode.lastChild?.nodeType===Node.TEXT_NODE) stateNode.lastChild.data='正在回复';
              syncReveal(current);
            }
          } else if(event.type==='state' && task.conversationId===conversationId) void fetchConversation().catch(report);
        });
      }
      if(task.conversationId===conversationId) await fetchConversation();
      await fetchSummary();
      schedulePoll();
    }).catch(error=>{
      if(!lifecycle.signal.aborted) report(error);
    }).finally(()=>{
      liveRuns.delete(task.id);
      foregroundRuns.delete(task.id);
      if(!tasks.some(item=>item.id===task.id && ACTIVE.has(item.state)))liveText.delete(task.id);
      schedulePoll();
    });
  }

  function schedulePoll() {
    clearTimeout(timer);
    if (!allTasks.some(task=>ACTIVE.has(task.state)) && !tasks.some(task=>ACTIVE.has(task.state)) || disposed) return;
    for (const task of [...tasks,...allTasks]) startForeground(task);
    timer = setTimeout(async()=>{
      try {
        const wasRunning=tasks.some(task=>ACTIVE.has(task.state));
        const results=await Promise.allSettled(!open ? [fetchSummary()] : wasRunning ? [fetchConversation()] : [fetchSummary(),fetchConversation()]);
        for (const result of results) if (result.status==='rejected') throw result.reason;
        if (wasRunning && !tasks.some(task=>ACTIVE.has(task.state))) {
          await fetchSummary();
          schedulePoll();
          if (open && conversationId) await markRead();
          render();
        }
        if(!open) schedulePoll();
      } catch (error) {
        report(error);
        if (!disposed) timer=setTimeout(schedulePoll,4000);
      }
    },open && tasks.some(task=>ACTIVE.has(task.state)) ? (tasks.some(task=>liveRuns.has(task.id)) ? 4500 : 900) : liveRuns.size ? 8000 : 2500);
  }

  async function markRead() {
    if (!conversationId || !notifications.some(item=>item.conversationId===conversationId && !item.readAt)) return;
    await api('/api/assistant/'+encodeURIComponent(conversationId)+'/read',{method:'POST',body:{}});
    await fetchSummary();
  }

  async function initialize() {
    if (initialized || !getState() || getState()?.capabilities?.guest) { render(); return; }
    if (!initialization) initialization = (async () => {
      await fetchSummary({selectInitial:true});
      await fetchConversation(conversationId, { scroll: true });
      if (open && !teachingPreview) await markRead();
      initialized = true;
      render();
    })().finally(() => { initialization = undefined; });
    await initialization;
  }

  async function create() {
    saveDraft();
    scrollPositions.set(conversationId,nearBottom() ? null : messagesNode.scrollTop);
    const conversation = await api('/api/assistant',{method:'POST',body:{}});
    conversations.unshift(conversation);
    conversationId = conversation.id;
    messages=[]; tasks=[];
    input.value=drafts.get(conversationId) || '';
  }

  async function sendMessage(item) {
    let owner = item.conversationId;
    if (sending.has(owner)) return;
    sending.add(owner);
    item.pendingStatus='sending';
    report('');
    render({scroll:true});
    try {
      if (!owner) {
        const conversation=await api('/api/assistant',{method:'POST',body:{}});
        conversations.unshift(conversation);
        if (conversationId==='') {
          conversationId=conversation.id;
          drafts.set(conversation.id,drafts.get('') || '');
          attachmentDrafts.set(conversation.id,attachmentsFor(''));
          drafts.delete('');
          attachmentDrafts.delete('');
        }
        sending.delete(owner);
        owner=conversation.id;
        sending.add(owner);
        item.conversationId=owner;
      }
      const submitted=await api('/api/assistant/'+encodeURIComponent(owner)+'/message',{
        method:'POST',body:{...item.payload,foreground:true},
      });
      startForeground(submitted.task);
      pendingMessages.delete(item.clientMessageId);
      const i=conversations.findIndex(entry=>entry.id===owner);
      if (i>=0 && submitted.conversation) conversations[i]=submitted.conversation;
      const currentAttachments=attachmentsFor(owner);
      attachmentDrafts.set(owner,currentAttachments.filter(file=>!item.fileIds.includes(file.id)));
      if (conversationId===owner) {
        messages=[...messages.filter(message=>message.id!==submitted.message.id &&
          message.clientMessageId!==item.clientMessageId),submitted.message];
        tasks=[...tasks.filter(task=>task.id!==submitted.task.id),submitted.task];
        render({scroll:true});
      }
      await fetchSummary();
      if (conversationId===owner) await fetchConversation(owner);
      else schedulePoll();
    } catch(error) {
      if (pendingMessages.has(item.clientMessageId)) {
        item.pendingStatus='failed';
        item.error=error?.message || '发送失败';
      } else {
        report(error);
      }
    } finally {
      sending.delete(owner);
      render();
    }
  }

  async function run(work) {
    if (busy) return;
    busy=true;
    report('');
    render();
    try { await work(); }
    catch (error) { report(error); }
    finally { busy=false; render(); }
  }

  document.addEventListener('click',event=>{
    if (!open || root.contains(event.target)) return;
    setHistory(false);
    for (const menu of root.querySelectorAll('.assistant-header details[open], .assistant-compose details[open]')) menu.open=false;
  },{signal:lifecycle.signal});
  root.addEventListener('click',event=>{
    const trigger=event.target.closest('[data-assistant-action]');
    for (const menu of root.querySelectorAll('.assistant-header details[open], .assistant-compose details[open]')) {
      if (!menu.contains(event.target)) menu.open=false;
    }
    if (!history.hidden && !history.contains(event.target) && !deletePanel.contains(event.target) && trigger?.dataset.assistantAction!=='history') setHistory(false);
    if (!trigger) return;
    const action=trigger.dataset.assistantAction;
    if (action==='fullscreen') { setFullscreen(!root.hasAttribute('data-fullscreen')); return; }
    if (action==='history') { setHistory(history.hidden); return; }
    if (action==='latest') {
      messagesNode.scrollTop=messagesNode.scrollHeight;
      updateJump();
      if (!event.detail) messagesNode.focus({preventScroll:true});
      return;
    }
    if (action==='choose-file') { files.click(); return; }
    if (action==='copy-code') {
      void navigator.clipboard.writeText($('pre code',trigger.parentElement).textContent).then(()=>{
        trigger.textContent='已复制';
      }).catch(report);
      return;
    }
    if (action==='quote-page') {
      context=pageContext;
      trigger.closest('details').open=false;
      render();
      input.focus();
      return;
    }
    if (action==='conversation') {
      const targetId=trigger.dataset.id;
      if (targetId===conversationId || sending.has('') || busy) return;
      setHistory(false);
      return void run(async()=>{
        saveDraft();
        scrollPositions.set(conversationId,nearBottom() ? null : messagesNode.scrollTop);
        conversationId=targetId;
        messages=[];tasks=[];
        input.value=drafts.get(conversationId) || '';
        renameForm.hidden=true;
        await fetchConversation(targetId,{scroll:true});
        const previous=scrollPositions.get(targetId);
        if (typeof previous==='number') messagesNode.scrollTop=previous;
        updateJump();
        await markRead();
        input.focus({preventScroll:true});
      });
    }
    if (['copy-message','edit-message','restore-message'].includes(action)) {
      const message = messages.find(item=>(item.clientMessageId || item.id)===trigger.dataset.message) ??
        pendingMessages.get(trigger.dataset.message);
      if (!message) return;
      if (action==='copy-message') {
        void navigator.clipboard.writeText(message.text).then(()=>{
          trigger.setAttribute('aria-label','已复制');
          trigger.innerHTML=icon('check');
        }).catch(report);
      } else if (input.value.trim()) {
        report('请先处理输入框里的草稿，再恢复这条消息。');
      } else {
        input.value=message.originalDraft ?? message.text;
        if (action==='restore-message') pendingMessages.delete(message.clientMessageId);
        report('');
        saveDraft();
        render();
        input.focus();
      }
      return;
    }
    if (action==='send-mode') {
      trigger.closest('details').open=false;
      const next=trigger.dataset.mode;
      if (next===sendMode() || savingSendMode) return;
      savingSendMode=true;
      render();
      void api('/api/settings',{method:'PATCH',body:{assistantSendMode:next}}).then(()=>{
        getState().settings.assistantSendMode=next;
      }).catch(report).finally(()=>{savingSendMode=false;render();});
      return;
    }
    if (action==='remove-file' || action==='retry-file') {
      const item=attachmentsFor().find(file=>file.id===trigger.dataset.file);
      if (!item) return;
      if (action==='remove-file') {
        attachmentDrafts.set(conversationId,attachmentsFor().filter(file=>file.id!==item.id));
        renderAttachments();
      } else void prepareFile(item,conversationId);
      return;
    }
    if (action==='retry-message') {
      const item=pendingMessages.get(trigger.dataset.message);
      if (item && item.conversationId===conversationId && !tasks.some(task=>ACTIVE.has(task.state))) void sendMessage(item);
      return;
    }
    if (action==='remove-pending') {
      const item=pendingMessages.get(trigger.dataset.message);
      if (item && item.conversationId===conversationId && item.pendingStatus==='failed') {
        pendingMessages.delete(item.clientMessageId);
        render();
      }
      return;
    }
    if (action==='close') { close(); return; }
    if (action==='auto-title') return void run(async()=>{
      await api('/api/assistant/'+encodeURIComponent(conversationId)+'/auto-title',{method:'POST',body:{}});
      await fetchSummary();
      renameForm.hidden=true;
      input.focus();
    });
    if (action==='clear-context') { context=null; render(); return; }
    if (action==='rename') {
      const target=conversations.find(item=>item.id===(trigger.dataset.id || conversationId));
      if (!target || busy) return;
      renameId=target.id;
      setHistory(false);
      renameForm.hidden=false;
      $('#assistant-title',root).value=target.title || '';
      render();
      $('#assistant-title',root).focus();
      $('#assistant-title',root).select();
      return;
    }
    if (action==='cancel-rename') { renameForm.hidden=true; input.focus(); return; }
    if (action==='delete') {
      const target=conversations.find(item=>item.id===trigger.dataset.id);
      if (!target || busy || deletePanel.open) return;
      deleteId=target.id;
      $('[data-delete-name]',deletePanel).textContent=target.title || '新对话';
      deletePanel.showModal();
      return;
    }
    if (action==='cancel-delete') { if (!busy) deletePanel.close(); return; }
    if (action==='new') return void run(async()=>{ renameForm.hidden=true; await create(); render({scroll:true}); input.focus(); });
    if (action==='confirm-delete' && deletePanel.open && deleteId) return void (async()=>{
      const target=deleteId;
      removedConversations.add(target);
      pendingDeletions.add(target);
      deletePanel.close();
      report('');
      if (conversationId===target) render();
      else if (!history.hidden) renderHistory();
      if (!history.hidden) historySearch.focus({preventScroll:true});
      try { await api('/api/assistant/'+encodeURIComponent(target),{method:'DELETE'}); }
      catch (error) {
        pendingDeletions.delete(target);
        removedConversations.delete(target);
        render();
        report(error);
        return;
      }
      pendingDeletions.delete(target);
      for (const [key,item] of pendingMessages) if (item.conversationId===target) pendingMessages.delete(key);
      drafts.delete(target);
      attachmentDrafts.delete(target);
      scrollPositions.delete(target);
      conversations=conversations.filter(item=>item.id!==target);
      notifications=notifications.filter(item=>item.conversationId!==target);
      allTasks=allTasks.filter(item=>item.conversationId!==target);
      if (conversationId===target) {
        conversationId=conversations.find(item=>!removedConversations.has(item.id))?.id ?? '';
        input.value=drafts.get(conversationId) || '';
        messages=[]; tasks=[];
        render({scroll:true});
        await fetchConversation(conversationId,{scroll:true}).catch(report);
      } else {
        notify();
      }
      schedulePoll();
    })();
    if (['cancel','retry','regenerate'].includes(action)) return void run(async()=>{
      const body = action==='cancel' ? {} : {modelConnectionId:chosenModel,foreground:true,...(action==='regenerate'?{taskId:trigger.dataset.task}:{})};
      await api('/api/assistant/'+encodeURIComponent(conversationId)+'/'+action,{method:'POST',body});
      await fetchConversation(conversationId,{scroll:action!=='cancel'});
    });
  });

  historySearch.addEventListener('input',renderHistory);
  deletePanel.addEventListener('cancel',event=>{ if (busy) event.preventDefault(); });
  messagesNode.addEventListener('scroll',()=>{followReveal=nearBottom();updateJump();},{passive:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)replyReveal.flush();},{signal:lifecycle.signal});
  reducedMotion.addEventListener('change',()=>{if(reducedMotion.matches)replyReveal.flush();},{signal:lifecycle.signal});
  root.addEventListener('keydown',event=>{
    if (deletePanel.open && event.key==='Escape') { event.stopImmediatePropagation(); return; }
    const menu = event.target.closest('.assistant-header details[open], .assistant-compose details[open]');
    if (menu && ['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      const buttons = [...menu.querySelectorAll('button:not([disabled]):not([hidden])')];
      if (!buttons.length) return;
      const index = buttons.indexOf(event.target);
      const next = event.key==='Home' ? 0 : event.key==='End' ? buttons.length-1 :
        event.key==='ArrowDown' ? (index+1)%buttons.length : (index<=0 ? buttons.length-1 : index-1);
      buttons[next]?.focus();
      event.preventDefault();
      return;
    }
    if (event.key!=='Escape') return;
    const disclosure = event.target.closest('details[open]');
    if (disclosure) { disclosure.open=false; $('summary',disclosure)?.focus(); }
    else if (!history.hidden) {
      setHistory(false);
      $('.assistant-header-actions [data-assistant-action="history"]',root).focus();
    } else if (root.hasAttribute('data-fullscreen')) {
      setFullscreen(false);
      fullscreenButton.focus({preventScroll:true});
    } else return;
    event.stopPropagation();
    event.preventDefault();
  });
  input.addEventListener('input',()=>{saveDraft();updateComposer();});
  input.addEventListener('keydown',event=>{
    if (event.key!=='Enter' || event.isComposing || event.keyCode===229 || event.repeat) return;
    const shouldSend=sendMode()==='enter' ? !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey :
      (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
    if (!shouldSend) return;
    event.preventDefault();
    $('.assistant-compose',root).requestSubmit();
  });
  files.addEventListener('change',()=>{
    const owner=conversationId;
    const list=attachmentsFor(owner);
    const incoming=[...files.files];
    files.value='';
    if (incoming.length+list.length>2) {
      report(new Error('最多添加两份文本附件。'));
      return;
    }
    for (const file of incoming) {
      const item={id:crypto.randomUUID(),file,name:file.name,type:file.type || '',status:'reading'};
      list.push(item);
      void prepareFile(item,owner);
    }
    $('.assistant-attachment-menu',root).open=false;
    renderAttachments();
  });
  root.addEventListener('change',event=>{
    if (event.target.id==='assistant-model-choice') {
      chosenModel=event.target.value;
    }
  });
  $('.assistant-compose',root).addEventListener('submit',event=>{
    event.preventDefault();
    event.stopPropagation();
    const text=input.value.trim();
    const selected=attachmentsFor();
    if (!text && !selected.length) { input.focus(); return; }
    if (selected.some(file=>file.status!=='ready')) {
      report(new Error('请等待附件读取完成或处理失败的附件。'));
      return;
    }
    if ([...pendingMessages.values()].some(item=>item.conversationId===conversationId && item.pendingStatus==='failed')) {
      report(new Error('请先重试或移除未发送的消息。'));
      return;
    }
    if (busy || sending.has(conversationId) || removedConversations.has(conversationId) || tasks.some(task=>ACTIVE.has(task.state))) return;
    const clientMessageId=crypto.randomUUID();
    const attachments=selected.map(file=>({name:file.name,text:file.text,type:file.type}));
    const requestContext=context && {type:context.type,id:context.id};
    const item={clientMessageId,id:clientMessageId,conversationId,role:'user',text,createdAt:new Date().toISOString(),
      attachments:attachments.map(({name,type})=>({name,type})),originalDraft:input.value,fileIds:selected.map(file=>file.id),
      payload:{text,clientMessageId,modelConnectionId:chosenModel,attachments,...(requestContext ? {context:requestContext} : {})}};
    input.value='';
    saveDraft();
    pendingMessages.set(clientMessageId,item);
    void sendMessage(item);
  });
  renameForm.addEventListener('submit',event=>{
    event.preventDefault();
    event.stopPropagation();
    const title=$('#assistant-title',root).value.trim();
    const target=renameId;
    if (!title || !target) return;
    void run(async()=>{
      const updated=await api('/api/assistant/'+encodeURIComponent(target),{method:'PATCH',body:{title}});
      const index=conversations.findIndex(item=>item.id===target);
      if (index>=0) conversations[index]=updated;
      renameForm.hidden=true;
      input.focus();
    });
  });
  root.addEventListener('click',event=>{
    const link=event.target.closest('.assistant-result-links a, .assistant-model-inline a');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(link.getAttribute('href'));
  });
  resizer.addEventListener('keydown',event=>{
    if (event.key==='ArrowLeft' || event.key==='ArrowRight') {
      event.preventDefault();
      setWidth(width + (event.key==='ArrowLeft' ? 20 : -20));
    } else if (event.key==='Home' || event.key==='End') {
      event.preventDefault();
      setWidth(event.key==='Home' ? 320 : 600);
    }
  });
  resizer.addEventListener('pointerdown',event=>{
    if (event.button!==0 || !event.isPrimary) return;
    event.preventDefault();
    resizer.setPointerCapture(event.pointerId);
    root.dataset.resizing = '';
    const startX=event.clientX, startWidth=width;
    let frame, nextWidth;
    const apply=()=>{
      frame=undefined;
      if(nextWidth!==undefined)setWidth(nextWidth,false);
      nextWidth=undefined;
    };
    const move=moveEvent=>{
      if (moveEvent.pointerId!==event.pointerId)return;
      nextWidth=startWidth+startX-moveEvent.clientX;
      frame ??= requestAnimationFrame(apply);
    };
    const finish=finishEvent=>{
      if (finishEvent.pointerId!==event.pointerId) return;
      resizer.removeEventListener('pointermove',move);
      resizer.removeEventListener('pointerup',finish);
      resizer.removeEventListener('lostpointercapture',finish);
      if(finishEvent.type==='pointerup')nextWidth=startWidth+startX-finishEvent.clientX;
      if(frame!==undefined)cancelAnimationFrame(frame);
      apply();
      delete root.dataset.resizing;
      saveWidth();
    };
    resizer.addEventListener('pointermove',move);
    resizer.addEventListener('pointerup',finish);
    resizer.addEventListener('lostpointercapture',finish);
  });

  function reveal() {
    open=true; root.hidden=false;
    document.body.classList.add('assistant-open');
    syncViewport();
    notify();
  }
  function show() {
    teachingPreview=false;
    reveal();
    const visibleConversation = initialized ? markRead().then(() => fetchConversation(undefined,{immediate:true})) : initialize();
    void visibleConversation.catch(report);
    requestAnimationFrame(() => {
      if (!open) return;
      (input.disabled ? $('[data-assistant-action="close"]', root) : input).focus({ preventScroll: true });
    });
  }
  function close() {
    teachingPreview=false;
    if (deletePanel.open) deletePanel.close();
    open=false; root.hidden=true;
    replyReveal.flush();
    setFullscreen(false);
    setHistory(false);
    document.body.classList.remove('assistant-open');
    notify();
  }
  function openNotification(id, action) {
    const notice = notifications.find(item => item.id === id);
    if (!notice) return;
    if (action !== 'open') {
      const match = /^link-([01])$/.exec(action);
      if (!match) return;
      const link = references(allTasks.find(task => task.id === notice.taskId)?.result)[Number(match[1])];
      if (link) navigate(link.href);
      return;
    }
    if (conversationId !== notice.conversationId) {
      saveDraft();
      conversationId = notice.conversationId;
      input.value = drafts.get(conversationId) || '';
      renameForm.hidden = true;
      if (deletePanel.open) deletePanel.close();
    }
    reveal();
    void run(async () => {
      await fetchConversation(conversationId, { scroll: true });
      await markRead();
    }).then(() => {
      if (!open || conversationId !== notice.conversationId) return;
      const taskNode = [...root.querySelectorAll('[data-assistant-task-id]')]
        .find(node => node.dataset.assistantTaskId === notice.taskId) ||
        [...root.querySelectorAll('[data-assistant-reply-task]')].find(node => node.dataset.assistantReplyTask === notice.taskId);
      if (taskNode) {
        taskNode.scrollIntoView({ block: 'nearest' });
        taskNode.focus({ preventScroll: true });
      } else $('[data-assistant-action="close"]', root).focus({ preventScroll: true });
    });
  }
  function setContext(value) {
    const next=value && ['asset','article','collection','source','proposal'].includes(value.type) && typeof value.id==='string' ? value : null;
    if (next?.type!==pageContext?.type || next?.id!==pageContext?.id) context=next;
    pageContext=next;
    render();
  }
  function refresh() { if (open) render(); }
  function destroy() { disposed=true;lifecycle.abort();clearTimeout(timer);close();root.replaceChildren(); }
  function previewForTeaching() {
    if (open) return;
    teachingPreview=true;
    reveal();
    return () => { if (teachingPreview) close(); };
  }
  root.addEventListener('pointerdown',()=>{teachingPreview=false;});
  root.addEventListener('keydown',()=>{teachingPreview=false;});
  return { open: show, close, previewForTeaching, toggle: () => open ? close() : show(), setContext, refresh, snapshot, openNotification,
    sync: () => void initialize().catch(report), destroy };
}
