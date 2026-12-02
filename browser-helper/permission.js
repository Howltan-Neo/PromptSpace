const params=new URLSearchParams(location.hash.slice(1));
const origin=params.get('origin');
const valid=origin && /^https:\/\/(?:[a-z\d-]+\.)+[a-z][a-z\d-]+$/.test(origin);
document.querySelector('#site').textContent=valid ? origin : '无法验证的网站';
const allow=document.querySelector('#allow');
allow.disabled=!valid;
document.querySelector('#cancel').onclick=()=>close();
allow.onclick=async()=>{
  allow.disabled=true;
  try {
    if (await chrome.permissions.request({origins:[origin+'/*']})) close();
    else document.querySelector('#status').textContent='未授权。你可以关闭此页。';
  } catch { document.querySelector('#status').textContent='未能读取浏览器权限。'; }
};
