import { json, updateUser, dispatch } from '../../lib/common.js';

// "立即跑一轮": flag it in user.json (so even a queued scheduled run picks it up) and wake the job
export async function onRequestPost({ env }) {
  await updateUser(env, (u) => { u.runRequestedAt = new Date().toISOString(); });
  return json({ ok: true, woke: await dispatch(env, 'round') });
}
