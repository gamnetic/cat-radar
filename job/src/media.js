// Downloads videos / gifs / images and stores them in R2 under media/<date>/ so the site can play them.
// 1) direct file URL from the scraper (IG, X, Reddit)   2) fallback: yt-dlp (TikTok, X, shared links)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';
import * as r2 from './r2.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAX = config.media.maxMb * 1024 * 1024;
const EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/svg+xml': 'svg' };
const CT = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'catradar-'));
const safe = (s) => String(s).replace(/[^a-z0-9_-]/gi, '_').slice(0, 80);

// ---------- yt-dlp ----------
let ytdlp = null;
async function ensureYtDlp() {
  if (ytdlp !== null) return ytdlp;
  if (config.media.ytdlpPath && fs.existsSync(config.media.ytdlpPath)) return (ytdlp = config.media.ytdlpPath);
  try {
    const bin = path.join(TMP, 'yt-dlp');
    const asset = process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
    const r = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`, { redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(bin));
    fs.chmodSync(bin, 0o755);
    return (ytdlp = bin);
  } catch (e) {
    console.error('yt-dlp unavailable:', e.message);
    return (ytdlp = '');
  }
}

function runYtDlp(bin, url, base) {
  return new Promise((resolve, reject) => {
    execFile(bin,
      ['-f', 'best[ext=mp4]/best', '--no-playlist', '--max-filesize', `${config.media.maxMb}M`,
        '--no-progress', '--quiet', '--no-warnings', '-o', base + '.%(ext)s', url],
      { timeout: 180_000 },
      (err, stdout, stderr) => {
        const name = path.basename(base);
        const f = fs.readdirSync(TMP).find((x) => x.startsWith(name + '.') && !x.endsWith('.part'));
        if (f) return resolve(path.join(TMP, f));
        reject(new Error((stderr || err?.message || 'failed').toString().split('\n').filter(Boolean).pop()));
      });
  });
}

// ---------- direct ----------
async function direct(url, base) {
  if (url.startsWith('mock:')) { // local demo
    const f = base + '.svg';
    fs.writeFileSync(f, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 40"><rect width="30" height="40" fill="#f08a4b"/><text x="6" y="24" font-size="12">🐱</text></svg>');
    return f;
  }
  const r = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  if (+r.headers.get('content-length') > MAX) throw new Error('文件太大');
  const ct = (r.headers.get('content-type') || '').split(';')[0].trim();
  if (ct.startsWith('text/')) throw new Error('不是媒体文件');
  const ext = EXT[ct] || path.extname(new URL(url).pathname).slice(1).toLowerCase() || 'bin';
  const file = `${base}.${ext}`;
  let size = 0;
  const limit = new TransformStream({
    transform(chunk, c) { size += chunk.byteLength; size > MAX ? c.error(new Error('文件太大')) : c.enqueue(chunk); },
  });
  try {
    await pipeline(Readable.fromWeb(r.body.pipeThrough(limit)), fs.createWriteStream(file));
  } catch (e) { fs.rmSync(file, { force: true }); throw e; }
  return file;
}

// target: { date, platform, id, url, mediaUrl, mediaType } -> sets target.media = {status, type, src}
export async function download(target) {
  if (target.media?.status === 'ok') return target.media;
  const base = path.join(TMP, safe(`${target.platform}_${target.id}`));
  const errors = [];
  let file = null;
  if (target.mediaUrl) {
    try { file = await direct(target.mediaUrl, base); } catch (e) { errors.push('直链: ' + e.message); }
  }
  if (!file && !config.mock && target.url && target.platform !== 'reddit') {
    const bin = await ensureYtDlp();
    if (bin) { try { file = await runYtDlp(bin, target.url, base); } catch (e) { errors.push('yt-dlp: ' + e.message); } }
  }
  if (!file) return (target.media = { status: 'error', error: errors.join(' | ') || '没有可下载的地址', at: new Date().toISOString() });

  const ext = path.extname(file).slice(1).toLowerCase();
  const key = `media/${target.date}/${path.basename(file)}`;
  try {
    await r2.put(key, fs.readFileSync(file), CT[ext] || 'application/octet-stream');
  } catch (e) {
    return (target.media = { status: 'error', error: '上传 R2 失败: ' + e.message, at: new Date().toISOString() });
  } finally {
    fs.rmSync(file, { force: true });
  }
  const type = ['jpg', 'jpeg', 'png', 'webp', 'svg'].includes(ext) ? 'image'
    : ext === 'gif' || target.mediaType === 'gif' ? 'gif' : 'video';
  return (target.media = { status: 'ok', type, src: '/' + key });
}
