import { json, getCookie, authToken } from '../lib/common.js';

// Public read-only site; anything that changes data or spends quota requires login.
//   open:   pages, /api/view/*, /api/user, /media/*
//   login:  every POST /api/* (except /api/login) and GET /share (phone share target)
const isWrite = (req, url) =>
  (req.method !== 'GET' && req.method !== 'HEAD' && url.pathname !== '/api/login') || url.pathname === '/share';

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  const loggedIn = !!env.APP_PASSWORD && getCookie(request, 'catradar') === (await authToken(env));

  if (url.pathname === '/api/me') return json({ loggedIn, canLogin: !!env.APP_PASSWORD });

  if (isWrite(request, url) && !loggedIn) {
    if (url.pathname === '/share') {
      return Response.redirect(`${url.origin}/login.html?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
    }
    return json({ error: env.APP_PASSWORD ? '请先登录' : '只读模式：未设置密码，不能操作' }, env.APP_PASSWORD ? 401 : 403);
  }
  return next();
}
