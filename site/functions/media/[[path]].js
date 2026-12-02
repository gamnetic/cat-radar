// Streams media from R2 with HTTP Range support (needed for video seeking, esp. iOS Safari).
const TYPES = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' };

export async function onRequestGet({ request, params, env }) {
  const parts = [].concat(params.path || []);
  if (!parts.length || parts.some((p) => p === '..')) return new Response('bad path', { status: 400 });
  const key = 'media/' + parts.join('/');
  const ext = key.split('.').pop().toLowerCase();
  const headers = {
    'content-type': TYPES[ext] || 'application/octet-stream',
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=86400',
  };
  const range = request.headers.get('range');
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (m && (m[1] || m[2])) {
    const head = await env.BUCKET.head(key);
    if (!head) return new Response('not found', { status: 404 });
    const size = head.size;
    let start, end;
    if (m[1] === '') { start = Math.max(0, size - +m[2]); end = size - 1; }
    else { start = +m[1]; end = m[2] === '' ? size - 1 : Math.min(+m[2], size - 1); }
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    const o = await env.BUCKET.get(key, { range: { offset: start, length: end - start + 1 } });
    return new Response(o.body, { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) } });
  }
  const o = await env.BUCKET.get(key);
  if (!o) return new Response('not found', { status: 404 });
  return new Response(o.body, { headers: { ...headers, 'content-length': String(o.size) } });
}
