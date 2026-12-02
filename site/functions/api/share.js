import { json, updateUser, dispatch, extractShare, newId } from '../../lib/common.js';

export async function onRequestPost({ request, env }) {
  const { url, text } = extractShare(await request.json().catch(() => ({})));
  if (!url && !text) return json({ error: '空的' }, 400);
  const share = { id: newId(), url, text, createdAt: new Date().toISOString() };
  await updateUser(env, (u) => { u.shares.push(share); });
  const woke = await dispatch(env, 'pending');
  return json({ share, woke });
}
