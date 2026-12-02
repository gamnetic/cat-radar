import { json, updateUser, dispatch } from '../../lib/common.js';

export async function onRequestPost({ request, env }) {
  const { id } = await request.json().catch(() => ({}));
  await updateUser(env, (u) => { const s = u.shares.find((x) => x.id === id); if (s) s.retryAt = new Date().toISOString(); });
  return json({ ok: true, woke: await dispatch(env, 'pending') });
}
