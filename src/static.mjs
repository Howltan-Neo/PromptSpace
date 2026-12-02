const mime = new Map([
  ['.html','text/html; charset=utf-8'], ['.css','text/css; charset=utf-8'], ['.js','text/javascript; charset=utf-8'],
  ['.mjs','text/javascript; charset=utf-8'], ['.webp','image/webp'], ['.png','image/png'], ['.jpg','image/jpeg'],
  ['.svg','image/svg+xml'], ['.woff2','font/woff2'], ['.ico','image/x-icon'],
  ['.txt','text/plain; charset=utf-8'], ['.zip','application/zip'],
]);
export function mimeOf(path) {
  return mime.get(path.slice(path.lastIndexOf('.')));
}

export function staticResponse(data, path, method) {
  return new Response(method === 'HEAD' ? null : data, {
    headers: {
      'Content-Type': mimeOf(path) ?? 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy':'no-referrer',
      'X-Content-Type-Options':'nosniff',
      'Cache-Control': /\.(?:html|css|m?js)$/i.test(path) ? 'no-cache' : 'public, max-age=120',
    }
  });
}

export function staticPath(path) {
  if (path === '/') return '/index.html';
  if (!/^\/[a-z0-9_./-]+$/i.test(path) || path.split('/').some(item => item === '..' || item === '.')) return null;
  return mimeOf(path) ? path : null;
}
