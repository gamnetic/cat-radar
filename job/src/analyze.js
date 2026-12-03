import { config } from './config.js';
import { S, today } from './state.js';

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

export const geminiCallsToday = () => S.db.geminiCalls[today()] || 0;

async function callGemini(model, prompt) {
  const res = await fetch(`${API}/${model}:generateContent?key=${config.gemini.key}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`Gemini(${model}) HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const j = await res.json();
  return (j?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
}

// OpenAI-compatible chat completions (Cloudflare Workers AI, Groq, OpenRouter...)
async function callOpenAI(model, prompt) {
  const { baseUrl, key } = config.llm;
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: 'You output only valid JSON, no markdown, no commentary.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.7,
      max_tokens: 8000,
    }),
    signal: AbortSignal.timeout(240_000),
  });
  if (!res.ok) throw new Error(`LLM(${model}) HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const j = await res.json();
  const msg = j?.choices?.[0]?.message || {};
  const text = typeof msg.content === 'string' ? msg.content
    : Array.isArray(msg.content) ? msg.content.map((c) => c.text || '').join('') : '';
  if (!text.trim()) throw new Error(`LLM(${model}) 返回为空`);
  return text;
}

function providers() {
  const list = [];
  if (config.llm.baseUrl && config.llm.key) {
    list.push([config.llm.model, (p) => callOpenAI(config.llm.model, p)]);
    if (config.llm.fallbackModel) list.push([config.llm.fallbackModel, (p) => callOpenAI(config.llm.fallbackModel, p)]);
  }
  if (config.gemini.key) {
    list.push([config.gemini.model, (p) => callGemini(config.gemini.model, p)]);
    if (config.gemini.fallbackModel) list.push([config.gemini.fallbackModel, (p) => callGemini(config.gemini.fallbackModel, p)]);
  }
  return list;
}

async function gemini(prompt) {
  const list = providers();
  if (!list.length) throw new Error('没有配置 AI 模型（CF_AI_TOKEN 或 GEMINI_API_KEY）');
  const db = S.db;
  const d = today();
  if ((db.geminiCalls[d] || 0) >= config.gemini.dailyCap) throw new Error(`今天 AI 已调用 ${config.gemini.dailyCap} 次，达到上限`);
  db.geminiCalls[d] = (db.geminiCalls[d] || 0) + 1;
  const errors = [];
  for (const [name, call] of list) {
    try {
      const out = parseJson(await call(prompt));
      lastModel = name;
      return out;
    } catch (e) {
      errors.push(e.message);
    }
  }
  throw new Error(errors.join(' || '));
}

export let lastModel = null;

function parseJson(text) {
  const cleaned = text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('Gemini 返回的不是 JSON: ' + cleaned.slice(0, 200));
  }
}

const fmt = (v) => (v == null ? '-' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'k' : String(v));

function line(p) {
  const text = (p.text || '').replace(/\s+/g, ' ').slice(0, 200);
  return `[${p.ref}] ${p.platform} @${p.author || '?'}${p.fromCreator ? ' (known AI-cat creator)' : ''} | +${fmt(p.likesPerHour)} likes/h${p.hot ? ' ACCELERATING' : ''} | likes ${fmt(p.likes)} | views ${fmt(p.views)} | ${p.ageHours}h old | followers ${fmt(p.followers)} | "${text}"${p.hashtags?.length ? ' #' + p.hashtags.slice(0, 8).join(' #') : ''}`;
}

const BRIEF = `You work for an X (Twitter) account that posts AI-GENERATED cat videos in a REALISTIC style (photorealistic / cinematic cats — never cartoon, anime or 3D-Pixar looks).
The owner watches which realistic AI-cat videos are going viral and makes her own version with AI video tools.
Audience: global, English-speaking. Explanations in Simplified Chinese (for her); prompts, captions and hashtags in English.`;

// Step 1 (cheap): which candidates are AI-generated cat videos, judged from text only.
export async function classifyPosts(posts) {
  const prompt = `${BRIEF}

Posts (published within 24h). Ref ids in brackets:
${posts.map(line).join('\n')}

For each post decide: is it an AI-generated cat video (a cat is the main subject AND it is AI-made: caption/hashtags mention AI / Sora / Veo / Kling / Runway / Midjourney / Hailuo etc., the account is a known AI-cat creator, or the described action is impossible for a real cat)?
Also flag posts whose text clearly says cartoon / anime / animation / pixar / 3d style.
Return JSON only: {"ai":["refs that are AI cat videos"],"cartoon":["refs that are clearly cartoon/anime/3D style"]}`;
  const out = await gemini(prompt);
  return { ai: Array.isArray(out?.ai) ? out.ai : [], cartoon: Array.isArray(out?.cartoon) ? out.cartoon : [] };
}

const ITEM_SHAPE = `{
 "ref": "ref id",
 "title": "short English name of what the video is",
 "title_zh": "中文标题",
 "why_hot": "为什么火：抓住了什么点、现在处于什么阶段（中文，1-2句）",
 "storyboard": ["镜头1：……（中文，每个镜头一句，3-6个镜头）"],
 "prompts": ["English generation prompt for shot 1 — photorealistic: subject, action, setting, camera, lens, lighting", "... one per shot"],
 "sound": "配乐或音效建议，没有就空字符串",
 "difficulty": 1 | 2 | 3,
 "caption_en": "ready-to-post X caption, under 200 chars",
 "hashtags": ["max 3, no #"]
}`;

// Step 2: write the breakdown for the posts that made the hot list.
export async function analyzePosts(posts, { done = [], skipped = [] } = {}) {
  const prompt = `${BRIEF}

These realistic AI-cat videos are climbing fast right now. Ref ids in brackets:
${posts.map(line).join('\n')}

She made before: ${done.join(' | ') || '(nothing yet)'}
She skipped: ${skipped.join(' | ') || '(nothing yet)'}

For EACH post explain why it works and give a shot-by-shot plan with one photorealistic English prompt per shot so she can make her own version (change the specifics so it is not a copy).
Return JSON only: {"items":[ITEM...]} where ITEM is:
${ITEM_SHAPE}`;
  const out = await gemini(prompt);
  return Array.isArray(out?.items) ? out.items : [];
}

export async function analyzeShare({ url, text, oembed }) {
  const prompt = `${BRIEF}

She saved this post while scrolling:
URL: ${url}
Caption/title: ${oembed?.title || '(unknown)'}
Author: ${oembed?.author || '(unknown)'}
Her note: ${text || '(none)'}

You cannot watch the video; infer from caption, URL and note. Explain why it works and how she can make her own realistic AI-cat version.
Return JSON only:
{"title":"","title_zh":"","why_hot":"中文","storyboard":["镜头1：……"],"prompts":["English photorealistic prompt per shot"],"sound":"","difficulty":1,"caption_en":"","hashtags":[],"search_terms":["1-3 short English search phrases to find more videos like this"]}`;
  return gemini(prompt);
}
