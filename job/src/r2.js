// Cloudflare R2 via its S3-compatible API. With LOCAL_R2_DIR set, uses a plain folder instead (local testing).
import fs from 'node:fs';
import path from 'node:path';
import { AwsClient } from 'aws4fetch';
import { config } from './config.js';

const { localDir, accountId, accessKeyId, secretAccessKey, bucket } = config.r2;
const local = !!localDir;
const enc = (k) => k.split('/').map(encodeURIComponent).join('/');

let aws, base;
if (!local) {
  if (!accountId || !accessKeyId || !secretAccessKey) throw new Error('R2 credentials missing (R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY)');
  aws = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' });
  base = `https://${accountId}.r2.cloudflarestorage.com/${bucket}`;
}

export async function getText(key) {
  if (local) {
    const f = path.join(localDir, key);
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  }
  const r = await aws.fetch(`${base}/${enc(key)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`R2 get ${key} HTTP ${r.status}`);
  return r.text();
}

export async function put(key, body, contentType = 'application/octet-stream') {
  if (local) {
    const f = path.join(localDir, key);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
    return;
  }
  const r = await aws.fetch(`${base}/${enc(key)}`, { method: 'PUT', body, headers: { 'content-type': contentType } });
  if (!r.ok) throw new Error(`R2 put ${key} HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export async function del(key) {
  if (local) return fs.rmSync(path.join(localDir, key), { force: true });
  const r = await aws.fetch(`${base}/${enc(key)}`, { method: 'DELETE' });
  if (!r.ok && r.status !== 404) throw new Error(`R2 delete ${key} HTTP ${r.status}`);
}

export async function list(prefix) {
  if (local) {
    const root = path.join(localDir, prefix);
    const out = [];
    const walk = (d) => {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else out.push(path.relative(localDir, p).split(path.sep).join('/'));
      }
    };
    walk(root);
    return out;
  }
  const keys = [];
  let token = null;
  do {
    const qs = new URLSearchParams({ 'list-type': '2', prefix, 'max-keys': '1000' });
    if (token) qs.set('continuation-token', token);
    const r = await aws.fetch(`${base}?${qs}`);
    if (!r.ok) throw new Error(`R2 list HTTP ${r.status}`);
    const xml = await r.text();
    for (const m of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) keys.push(m[1].replace(/&amp;/g, '&'));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/) || [])[1] : null;
  } while (token);
  return keys;
}
