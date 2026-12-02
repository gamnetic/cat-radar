// Web Share Target (Android PWA): "Share" in TikTok / X / IG -> /share?url=&text=&title=
import { updateUser, dispatch, extractShare, newId } from '../lib/common.js';

export async function onRequestGet({ request, env }) {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const { url, text } = extractShare(q);
  if (url || text) {
    await updateUser(env, (u) => { u.shares.push({ id: newId(), url, text, createdAt: new Date().toISOString() }); });
    await dispatch(env, 'pending');
  }
  return Response.redirect(new URL('/?tab=shares&saved=1', request.url).toString(), 302);
}
