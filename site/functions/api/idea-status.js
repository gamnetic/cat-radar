import { json, updateUser } from '../../lib/common.js';

// body: { id, status: 'done'|'skip'|null, title, column }
export async function onRequestPost({ request, env }) {
  const b = await request.json().catch(() => ({}));
  if (!b.id || (b.status && !['done', 'skip'].includes(b.status))) return json({ error: 'bad request' }, 400);
  await updateUser(env, (u) => {
    if (b.status) u.statuses[b.id] = { status: b.status, at: new Date().toISOString(), title: String(b.title || '').slice(0, 200), column: b.column };
    else delete u.statuses[b.id];
  });
  return json({ ok: true });
}
