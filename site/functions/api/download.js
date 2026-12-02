import { json, updateUser, dispatch } from '../../lib/common.js';

// "存到本站" on a hot-list post
export async function onRequestPost({ request, env }) {
  const { key } = await request.json().catch(() => ({}));
  if (!key) return json({ error: 'bad request' }, 400);
  await updateUser(env, (u) => { u.downloads.push({ key, at: new Date().toISOString() }); });
  return json({ ok: true, woke: await dispatch(env, 'pending') });
}
