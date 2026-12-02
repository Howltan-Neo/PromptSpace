export const websiteIconTypes = new Set(['image/png','image/jpeg','image/gif','image/webp','image/x-icon','image/vnd.microsoft.icon','image/svg+xml']);
export const websiteIconLimit = 128 * 1024;

export async function readWebsiteIcon(value, inspect, download, signal) {
  const page = new URL(value);
  page.search = '';
  page.hash = '';
  const deadline = AbortSignal.timeout(8500);
  const requestSignal = signal ? AbortSignal.any([signal,deadline]) : deadline;
  let candidates = [];
  try { candidates = (await inspect(page.href,{signal:requestSignal})).icons ?? []; }
  catch { requestSignal.throwIfAborted(); }
  candidates = [...new Set([...candidates.slice(0,2),new URL('/favicon.ico',page).href])];
  for (const candidate of candidates) {
    try { return await download(candidate,requestSignal); }
    catch { requestSignal.throwIfAborted(); }
  }
  return null;
}
