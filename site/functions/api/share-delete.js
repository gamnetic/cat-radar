import { json, updateUser } from '../../lib/common.js';

export async function onRequestPost({ request, env }) {
  const { id } = await request.json().catch(() => ({}));
  await updateUser(env, (u) => { u.shares = u.shares.filter((s) => s.id !== id); });
  return json({ ok: true });
}
