import { captureModes } from './capture-cloud-ui.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const statuses = {queued:'排队中',running:'处理中',waiting:'等待补充',failed:'处理失败',done:'已完成',cancelled:'已取消',paused:'已暂停'};

export function renderDraftBox({jobs=[],sources=[],guest=false,showRemovedJobs=false,selecting=false,selected=new Set(),chat=false}={}) {
  const items=jobs.filter(job=>Boolean(job.removed)===showRemovedJobs).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  const action=showRemovedJobs?'job-batch-unremove':'job-batch-remove';
  const rows=items.map(job=>{
    const source=sources.find(item=>item.id===job.sourceId);
    const title=source?.title || source?.url || '未命名资料';
    const checkbox=selecting&&!guest ? `<input class="managed-checkbox" data-selection="capture" type="checkbox" value="${escape(job.id)}" aria-label="选择 ${escape(title)}"${selected.has(job.id)?' checked':''}>` : '';
    const control=(action,label)=>`<button class="button button-secondary" type="button" data-action="${action}" data-id="${escape(job.id)}">${label}</button>`;
    const running=['queued','running'].includes(job.state);
    const runControls=showRemovedJobs ? '' : job.state==='paused' ? control('resume-job','继续') :
      running ? control('pause-job','暂停')+control('cancel-job','取消任务') :
      ['failed','waiting','cancelled'].includes(job.state) ? control('retry','重试') : '';
    const controls=!guest&&!selecting ? runControls+control(showRemovedJobs?'job-unremove':'job-remove',showRemovedJobs?'恢复':'移除记录') : '';
    const status = job.stage==='authorization' && job.state==='waiting' ? '等待授权' :
      job.stage==='model-settings' && job.state==='waiting' ? '等待模型配置' : statuses[job.state]||job.state;
    return `<div class="draft-job managed-row">${checkbox}<div class="draft-job-copy"><h3>${escape(title)}</h3><p>${escape(job.error || status)}</p></div><span class="status ${escape(job.state)}">${escape(status)}</span><div class="draft-job-actions"><button class="button button-secondary" type="button" data-action="source" data-id="${escape(job.sourceId)}">查看</button>${controls}</div></div>`;
  }).join('');
  const toolbar=guest?'':`<div class="capture-job-tools"><div class="segmented" role="group" aria-label="草稿记录状态"><button type="button" data-action="job-list" data-value="recent" aria-pressed="${!showRemovedJobs}" class="${showRemovedJobs?'':'active'}">最近记录</button><button type="button" data-action="job-list" data-value="removed" aria-pressed="${showRemovedJobs}" class="${showRemovedJobs?'active':''}">已移除</button></div><button type="button" class="button button-secondary" data-action="manage-toggle" data-value="capture" aria-pressed="${selecting}"${selecting||items.length?'':' disabled'}>${selecting?'完成选择':'批量选择'}</button>${selecting?`<div class="batch-bar" data-batch-scope="capture"><span role="status">已选 <strong data-selection-count>${selected.size}</strong> 项</span><button type="button" class="button button-secondary" data-action="manage-select-all" data-value="capture">全选当前列表</button><button type="button" class="button button-subtle" data-action="${action}" data-batch-command${selected.size?'':' disabled'}>${showRemovedJobs?'批量恢复':'移除所选'}</button></div>`:''}</div>`;
  return `<div class="draft-page"><div class="page-heading"><div><h1>草稿箱</h1><p>先保存链接、文字和附件，整理好后再入库。</p></div>${guest?'':'<button type="button" class="button button-secondary" data-action="capture-new-batch">批量添加链接</button>'}</div>
  <div class="draft-layout"><section class="panel draft-editor"><div class="draft-section-heading"><div><h2>新建草稿</h2><p>保存一条资料，或一次添加多条链接。</p></div></div>
  <form id="capture-form" class="form-grid"><div class="field" data-teach-target="draft-form"><label for="capture-title">标题（可选）</label><input id="capture-title" name="title" placeholder="给这份资料起个名字"></div>
  <div class="field"><label for="capture-urls">链接</label><textarea id="capture-urls" name="urls" rows="3" placeholder="每行一个链接"></textarea></div>
  <div class="field"><label for="capture-mode">链接处理</label><select id="capture-mode" name="mode"><option value="auto">自动归类</option><option value="archive">作为原文归档</option><option value="analyze">作为资料分析</option></select><small>自动识别文章、作者主页和实用网站。附有原文或文件时保存为草稿。</small></div>
  <details><summary>本次采集方式</summary><div class="field"><label for="capture-mode-override">运行模式</label>
    <select name="captureMode" id="capture-mode-override"><option value="">使用默认模式</option>
    ${captureModes.map(([id,label])=>`<option value="${id}">${label}</option>`).join('')}</select></div></details>
  <div class="field"><label for="capture-text">原文或笔记</label><textarea id="capture-text" name="text" rows="6" placeholder="粘贴你想保存的文字"></textarea><small>受限网页可以保存链接，并在这里补充正文。</small></div>
  <div class="field">
    <label for="capture-files">附件</label>
    <div class="drop-zone">
      <input id="capture-files" name="files" type="file" multiple accept=".png,.jpg,.jpeg,.gif,.webp,.txt,.md,.markdown,.pdf,.json" aria-label="添加附件" aria-describedby="capture-drop-hint">
      <label class="draft-file-picker" for="capture-files"><span class="draft-file-icon"><svg aria-hidden="true"><use href="#i-plus"/></svg></span>添加附件</label>
      <span class="drop-hint" id="capture-drop-hint" role="status">可拖放图片、Markdown 或其他支持的附件</span>
    </div>
  </div>
  <div><button class="button button-primary" type="submit">保存草稿</button></div><div class="form-error" role="alert"></div></form>${guest?'<p class="draft-signin">登录个人空间后可以保存草稿。</p>':`<details class="studio-client"><summary>查找同目录的相关页面</summary><form id="capture-discover-form" class="form-grid"><div class="field"><label for="capture-discover-url">起始网址</label><input id="capture-discover-url" name="url" type="url" required></div>
    <div class="field"><label for="capture-discover-keyword">路径关键词（可选）</label><input id="capture-discover-keyword" name="keyword" maxlength="100"></div>
    <div class="field"><label for="capture-discover-depth">查找范围</label><select id="capture-discover-depth" name="depth"><option value="1">当前页的链接</option><option value="2">继续查找一层</option></select></div>
    <button class="button button-secondary" type="submit">查找相关链接</button><p class="form-error" role="alert"></p><p id="capture-discover-status" role="status"></p></form></details>`}</section>
  <section class="panel draft-queue"><div class="draft-section-heading"><div><h2>${showRemovedJobs?'已移除的记录':'草稿记录'}</h2><p>查看处理状态、补充内容和管理记录。</p></div><span class="draft-count">${items.length}</span></div>${toolbar}<div class="draft-jobs">${rows||`<p class="draft-empty">${showRemovedJobs?'没有已移除的记录。':'保存的草稿会显示在这里。'}</p>`}</div>${chat?'':'<p class="draft-note">配置模型后可使用 AI 提炼，草稿可随时保存。</p>'}</section></div></div>`;
}
