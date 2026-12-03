// Shared helpers for Pages Functions. env.BUCKET = R2 binding, env.APP_PASSWORD, env.GH_TOKEN, env.GH_REPO

export const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export function getCookie(request, name) {
  const c = request.headers.get('cookie') || '';
  const m = c.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

export async function authToken(env) {
  const data = new TextEncoder().encode('cat-radar:' + env.APP_PASSWORD);
  const h = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- user.json (statuses, shares, requests) ----------
const emptyUser = () => ({ statuses: {}, shares: [], removedTerms: [], downloads: [], runRequestedAt: '' });

function belgradeDate(offsetDays = 0) {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());
  const x = new Date(d + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() - offsetDays);
  return x.toISOString().slice(0, 10);
}

function prune(u) {
  const cutoff = new Date(Date.now() - 4 * 864e5).toISOString(); // a bit more than the 3 days of content
  for (const [id, v] of Object.entries(u.statuses)) if ((v.at || '') < cutoff) delete u.statuses[id];
  u.shares = u.shares.filter((s) => (s.createdAt || '').slice(0, 10) >= belgradeDate(3)).slice(-200);
  u.downloads = u.downloads.slice(-100);
  u.removedTerms = u.removedTerms.slice(-50);
}

export async function readUser(env) {
  const o = await env.BUCKET.get('user.json');
  if (!o) return { data: emptyUser(), etag: null };
  return { data: { ...emptyUser(), ...(await o.json()) }, etag: o.etag };
}

// read-modify-write with an etag check so two quick taps don't overwrite each other
export async function updateUser(env, fn) {
  for (let i = 0; i < 4; i++) {
    const { data, etag } = await readUser(env);
    const result = fn(data);
    prune(data);
    const opts = { httpMetadata: { contentType: 'application/json' } };
    if (etag) opts.onlyIf = { etagMatches: etag };
    const ok = await env.BUCKET.put('user.json', JSON.stringify(data), opts);
    if (ok) return result ?? data;
  }
  throw new Error('保存冲突，请重试');
}

// ---------- wake up the GitHub Actions job ----------
export async function dispatch(env, task) {
  if (!env.GH_TOKEN || !env.GH_REPO) return false;
  try {
    const r = await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/tick.yml/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GH_TOKEN}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'cat-radar',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ref: env.GH_REF || 'main', inputs: { task } }),
    });
    return r.status === 204;
  } catch {
    return false;
  }
}

export function extractShare({ url, text, title }) {
  const all = [url, text, title].filter(Boolean).join(' ');
  const found = all.match(/https?:\/\/[^\s"'<>]+/);
  const link = (url && /^https?:/.test(url) ? url : found?.[0]) || '';
  const note = [title, text].filter(Boolean).join(' ').replace(link, '').trim();
  return { url: String(link).slice(0, 500), text: note.slice(0, 1000) };
}

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
