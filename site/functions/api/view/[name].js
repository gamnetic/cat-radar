import { json } from '../../../lib/common.js';

const OK = /^((ideas|posts|list)-\d{4}-\d{2}-\d{2}|status|shares)\.json$/;

// streams pre-computed JSON from R2 (written by the GitHub Actions job)
export async function onRequestGet({ params, env }) {
  const name = params.name;
  if (!OK.test(name)) return json({ error: 'bad name' }, 400);
  const o = await env.BUCKET.get('view/' + name);
  if (!o) return json({});
  return new Response(o.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
