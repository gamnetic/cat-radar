import { json, getCookie, authToken } from '../lib/common.js';

const OPEN = new Set(['/login.html', '/login', '/api/login', '/manifest.json', '/icon.svg', '/sw.js', '/style.css']);

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  if (!env.APP_PASSWORD || OPEN.has(url.pathname)) return next();
  if (getCookie(request, 'catradar') === (await authToken(env))) return next();
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return json({ error: 'unauthorized' }, 401);
  return Response.redirect(`${url.origin}/login.html?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
}
