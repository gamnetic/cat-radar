import { json, getCookie, authToken } from '../lib/common.js';

const OPEN = new Set(['/login.html', '/login', '/api/login', '/manifest.json', '/icon.svg', '/sw.js', '/style.css']);

const NOT_CONFIGURED = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:system-ui,sans-serif;padding:32px;line-height:1.6">
<h2>网站已锁定</h2><p>还没有设置登录密码。请在 Cloudflare → Workers &amp; Pages → cat-radar → Settings → Variables and Secrets
添加一个类型为 <b>Secret</b> 的变量 <code>APP_PASSWORD</code>。</p></body>`;

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  // fail closed: no password configured => nothing is reachable
  if (!env.APP_PASSWORD) {
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/') || url.pathname === '/share') return json({ error: 'APP_PASSWORD not set' }, 503);
    return new Response(NOT_CONFIGURED, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  if (OPEN.has(url.pathname)) return next();
  if (getCookie(request, 'catradar') === (await authToken(env))) return next();
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return json({ error: 'unauthorized' }, 401);
  return Response.redirect(`${url.origin}/login.html?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
}
