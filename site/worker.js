// Cloudflare Worker entry: auth middleware + API routes + static assets (public/).
// Reuses the handlers in functions/ (same signatures as Pages Functions).
import * as middleware from './functions/_middleware.js';
import * as login from './functions/api/login.js';
import * as view from './functions/api/view/[name].js';
import * as user from './functions/api/user.js';
import * as ideaStatus from './functions/api/idea-status.js';
import * as share from './functions/api/share.js';
import * as shareDelete from './functions/api/share-delete.js';
import * as shareRetry from './functions/api/share-retry.js';
import * as watchDelete from './functions/api/watch-delete.js';
import * as download from './functions/api/download.js';
import * as run from './functions/api/run.js';
import * as shareTarget from './functions/share.js';
import * as media from './functions/media/[[path]].js';

const POST = {
  '/api/login': login,
  '/api/idea-status': ideaStatus,
  '/api/share': share,
  '/api/share-delete': shareDelete,
  '/api/share-retry': shareRetry,
  '/api/watch-delete': watchDelete,
  '/api/download': download,
  '/api/run': run,
};

async function route(request, env) {
  const url = new URL(request.url);
  const p = url.pathname;
  const m = request.method;
  const ctx = (params = {}) => ({ request, env, params });

  if (m === 'POST' && POST[p]) return POST[p].onRequestPost(ctx());
  if (m === 'GET' && p === '/api/user') return user.onRequestGet(ctx());
  if (p === '/api/me') return new Response('{}', { headers: { 'content-type': 'application/json' } });
  if (m === 'GET' && p.startsWith('/api/view/')) return view.onRequestGet(ctx({ name: decodeURIComponent(p.slice(10)) }));
  if (m === 'GET' && p === '/share') return shareTarget.onRequestGet(ctx());
  if (m === 'GET' && p.startsWith('/media/')) return media.onRequestGet(ctx({ path: p.slice(7).split('/').map(decodeURIComponent) }));
  if (p.startsWith('/api/')) return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  return env.ASSETS.fetch(request);
}

import { dispatch } from './lib/common.js';

export default {
  async fetch(request, env) {
    return middleware.onRequest({ request, env, next: () => route(request, env) });
  },
  // Reliable clock: GitHub's own cron is often delayed or skipped, so Cloudflare wakes the job every 30 min.
  // The job itself decides (by Belgrade time) whether it's time to refresh; extra wake-ups are harmless.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dispatch(env, 'auto'));
  },
};
