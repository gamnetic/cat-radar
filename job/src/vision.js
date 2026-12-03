// Looks at a post's cover image with a Cloudflare Workers AI vision model and answers:
// is there a cat, does it look photorealistic (not cartoon / anime / 3D render), does it look AI-made?
import { config } from './config.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const PROMPT = `Look at this image (a frame/cover from a social media video). Answer ONLY with JSON:
{"cat": true|false, "realistic": true|false, "style": "photo|cinematic|3d|cartoon|anime|painting|other"}
"cat": a cat is the main subject.
"realistic": the cat looks like real photographic footage (photorealistic / cinematic), NOT cartoon, anime, illustration, clay, or obvious 3D/Pixar-style render. Photorealistic AI images count as realistic.`;

async function imageDataUri(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error('thumb HTTP ' + r.status);
  const ct = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
  if (!ct.startsWith('image/')) throw new Error('thumb not an image');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 4 * 1024 * 1024) throw new Error('thumb too large');
  return `data:${ct};base64,${buf.toString('base64')}`;
}

function runUrl(model) {
  const base = config.llm.baseUrl.replace(/\/v1\/?$/, '');
  return `${base}/run/${model}`;
}

function parse(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no JSON');
  const j = JSON.parse(m[0]);
  return { cat: !!j.cat, realistic: !!j.realistic, style: j.style || null };
}

export const visionAvailable = () => /api\.cloudflare\.com/.test(config.llm.baseUrl) && !!config.llm.key;

// returns {cat, realistic, style, model} or null when it can't tell
export async function checkImage(url) {
  if (!url || !visionAvailable()) return null;
  let data;
  try { data = await imageDataUri(url); } catch { return null; }
  for (const model of config.vision.models) {
    try {
      const r = await fetch(runUrl(model), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llm.key}` },
        body: JSON.stringify({
          messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image_url', image_url: { url: data } }] }],
          max_tokens: 120,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const text = j?.result?.response ?? j?.result?.choices?.[0]?.message?.content ?? j?.choices?.[0]?.message?.content;
      return { ...parse(typeof text === 'string' ? text : JSON.stringify(text)), model };
    } catch { /* try next model */ }
  }
  return null;
}
