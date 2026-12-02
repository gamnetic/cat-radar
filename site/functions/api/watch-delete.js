import { json, updateUser } from '../../lib/common.js';

export async function onRequestPost({ request, env }) {
  const { term } = await request.json().catch(() => ({}));
  if (!term) return json({ error: 'bad request' }, 400);
  await updateUser(env, (u) => { if (!u.removedTerms.includes(term)) u.removedTerms.push(term); });
  return json({ ok: true });
}
