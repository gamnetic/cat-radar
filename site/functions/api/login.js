import { json, authToken } from '../../lib/common.js';

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => ({}));
  if (!env.APP_PASSWORD || String(body.password || '') !== env.APP_PASSWORD) return json({ error: '密码不对' }, 401);
  const res = json({ ok: true });
  res.headers.append('set-cookie', `catradar=${await authToken(env)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${3600 * 24 * 365}`);
  return res;
}
