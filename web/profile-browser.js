export function readProfileInBrowser(url,kind='profile') {
  return new Promise((resolve,reject)=>{
    const id = crypto.randomUUID();
    let timer;
    const finish = (error,result)=>{
      clearTimeout(timer);
      window.removeEventListener('message',receive);
      if (error) reject(error instanceof Error ? error : new Error(error));
      else resolve(result);
    };
    const receive = event=>{
      const message = event.data;
      if (event.source!==window || event.origin!==location.origin || message?.type!=='promptspace:profile-result' || message.id!==id) return;
      if (message.phase==='started') {
        clearTimeout(timer);
        timer = setTimeout(()=>finish('浏览器助手读取超时，请查看打开的作者主页后重试。'),40000);
      } else if (message.phase==='finished') {
        if (kind==='profile' && /只识别已保存的小红书/.test(message.error || '')) {
          finish(Object.assign(new Error('需要更新浏览器助手。'),{code:'EXTENSION_REQUIRED'}));
          return;
        }
        finish(message.error || (!(kind==='website' ? message.title : message.name) ? '浏览器未返回可识别的资料。' : ''),message);
      }
    };
    window.addEventListener('message',receive);
    timer = setTimeout(()=>finish(Object.assign(new Error('需要浏览器助手。'),{code:'EXTENSION_REQUIRED'})),1200);
    window.postMessage({type:'promptspace:recognize-'+kind,id,url},location.origin);
  });
}
