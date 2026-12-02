const escape = value=>String(value ?? '').replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
}[char]));

export const captureModes = [
  ['local','本地优先'], ['smart','智能选择'], ['cloud','Cloud API'],
];

export function cloudConnectionFields(info) {
  return `<div class="panel-head"><div><h2>Crawl4AI Cloud</h2><p>使用自己的账户读取网页或运行专业采集工具。</p></div>
    <span class="status">${info.configured ? (info.enabled?'已启用':'已停用') : '尚未配置'}</span></div>
    ${info.ready ? `<form id="capture-cloud-connection" class="form-grid">
      <div class="field"><label for="capture-cloud-key">Crawl4AI API Key</label>
      <input id="capture-cloud-key" type="password" name="apiKey" autocomplete="off" maxlength="512" minlength="12"
        placeholder="${info.configured?escape(info.mask):'输入你的密钥'}"${info.configured?'':' required'}></div>
      <label class="studio-engine-toggle"><input type="checkbox" name="enabled"${!info.configured||info.enabled?' checked':''}>启用 Cloud 服务</label>
      <div class="form-actions"><button class="button button-primary" type="submit" value="save">保存连接</button>
      ${info.configured?`<button class="button button-secondary" type="submit" value="test" formnovalidate>测试连接</button>
        <button class="button button-subtle" type="submit" value="delete" formnovalidate>删除密钥</button>`:''}</div>
      <p class="form-error" role="alert"></p></form>` : '<p>站点的加密存储尚未启用。</p>'}
      ${info.error?'<p role="alert">'+escape(info.error)+'</p>':''}
      <p role="status">${info.lastTest ? info.lastTest.ok
        ? '最近连接成功'+(info.lastTest.balance===null?'':' · 官方余额 '+escape(info.lastTest.balance)+' 积分')
        : escape(info.lastTest.reason) : ''}</p>
      <p class="muted small"><a href="https://crawl4ai.com/" target="_blank" rel="noopener noreferrer">官网</a> ·
      <a href="https://crawl4ai.com/app/" target="_blank" rel="noopener noreferrer">控制台</a> ·
      <a href="https://crawl4ai.com/app/#toolkit" target="_blank" rel="noopener noreferrer">官方工具箱</a></p>`;
}

export function cloudCaptureControls(info) {
  if (!info) return '';
  const ready = info.enabled && info.taskCredits>0;
  return `<details class="studio-client" id="studio-cloud-options"><summary>Cloud API · ${info.enabled?'已启用':info.configured?'已停用':'尚未配置'}</summary>
    <p><a class="text-link" href="#models">在 API 连接管理凭证</a></p>
    <form id="studio-cloud-settings" class="form-grid">
      <div class="field"><label for="studio-cloud-mode">默认运行模式</label><select id="studio-cloud-mode" name="mode">
      ${captureModes.map(([id,label])=>`<option value="${id}"${id===info.mode?' selected':''}>${label}</option>`).join('')}</select></div>
      <label class="studio-engine-toggle"><input name="cloudFallback" type="checkbox"${info.cloudFallback?' checked':''}>允许采集失败后使用 Cloud 积分</label>
      <div class="studio-filter-row">
      <div class="field"><label for="studio-cloud-month">月度积分上限</label><input id="studio-cloud-month" name="monthlyCredits" type="number" min="0" max="10000" step="0.01" value="${escape(info.monthlyCredits)}" required></div>
      <div class="field"><label for="studio-cloud-task">单次积分上限</label><input id="studio-cloud-task" name="taskCredits" type="number" min="0" max="25" step="0.01" value="${escape(info.taskCredits)}" required></div></div>
      <div><button type="submit" class="button button-secondary">保存模式和预算</button></div><p role="status" id="studio-cloud-status"></p>
      ${info.usage?`<p>本月此工作区已报告 ${escape(info.usage.credits)} 积分 · 待核对预留 ${escape(info.usage.unsettled)} · 调用 ${escape(info.usage.calls)} 次</p>`:''}
    </form>
  </details>
  <details class="studio-client" id="studio-cloud-toolkit"><summary>Cloud 工具测试</summary>
    <form id="studio-cloud-tool-form" class="form-grid"><div class="field"><label for="studio-cloud-tool">工具</label>
    <select id="studio-cloud-tool" name="tool">${(info.tools ?? []).map(tool=>`<option value="${escape(tool.id)}">${escape(tool.platform)} · ${escape(tool.title)} · 预留 ${escape(tool.maxCredits)} 积分</option>`).join('')}</select></div>
    <div class="field"><label for="studio-cloud-input">网址、关键词、视频 ID 或用户名</label><input id="studio-cloud-input" name="input" required maxlength="2048"></div>
    <label class="studio-engine-toggle"><input type="checkbox" name="confirmed" required>使用我的 Cloud 积分运行本次测试</label>
    <label class="studio-engine-toggle"><input type="checkbox" name="fresh">要求服务重新获取数据</label>
    <div><button type="submit" class="button button-secondary"${ready?'':' disabled'}>运行并预览</button></div>
    <p id="studio-cloud-tool-status" role="status">${ready?'':'启用服务并设置预算后可运行。'}</p>
    <pre id="studio-cloud-tool-preview" class="studio-pre" hidden></pre></form>
  </details>`;
}

export function nativeCaptureControls(info) {
  if (!info?.tools?.length) return '';
  const platforms = [...new Set(info.tools.map(tool=>tool.platform))];
  return `<details class="studio-client"><summary>独立工具测试 · ${platforms.length} 个来源</summary>
    <form id="studio-native-tool-form" class="form-grid"><div class="field"><label for="studio-native-tool">采集工具</label>
      <select id="studio-native-tool" name="tool">${platforms.map(platform=>`<optgroup label="${escape(platform)}">${info.tools
        .filter(tool=>tool.platform===platform).map(tool=>`<option value="${escape(tool.id)}">${escape(tool.title)}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <div class="field"><label for="studio-native-input">公开网址、编号或关键词</label><input id="studio-native-input" name="input" required maxlength="2048"></div>
      <div><button type="submit" class="button button-secondary">测试并预览</button></div><p id="studio-native-status" role="status"></p>
      <pre class="studio-pre" id="studio-native-preview" hidden></pre></form>
  </details>`;
}
