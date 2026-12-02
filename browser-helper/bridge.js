window.addEventListener('message', async event => {
  const message = event.data;
  const type = message?.type==='promptspace:recognize-website' ? 'recognize-website' :
    message?.type==='promptspace:recognize-profile' ? 'recognize-profile' : '';
  if (event.source!==window || event.origin!==location.origin || !type ||
      typeof message.id!=='string' || typeof message.url!=='string') return;
  const post = (phase, values={})=>window.postMessage({type:'promptspace:profile-result',id:message.id,phase,...values},location.origin);
  try {
    const pending = chrome.runtime.sendMessage({type,url:message.url});
    post('started');
    post('finished',await pending);
  } catch { post('finished',{error:'浏览器助手连接已失效，请刷新 PromptSpace 后重试。'}); }
});
