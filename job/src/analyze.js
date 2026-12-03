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
  return `[${p.ref}] ${p.platform} @${p.author || '?'}${p.fromCreator ? ' (known AI-cat creator)' : ''} | score ${p.score}${p.hot ? ' | ACCELERATING' : ''} | views ${fmt(p.views)} | likes ${fmt(p.likes)} | ${p.ageHours}h old | followers ${fmt(p.followers)} | sound: ${p.music || '-'} | "${text}"${p.hashtags?.length ? ' #' + p.hashtags.slice(0, 8).join(' #') : ''}`;
}

const BRIEF = `You are the content strategist for an X (Twitter) account that posts AI-GENERATED cat videos (cats made with AI video/image models — any style: realistic, cinematic, cartoon, cat soap-opera dramas, cats doing human jobs, etc.).
The owner watches what AI-cat content is going viral and makes her own version with AI generation tools.
Audience: global, English-speaking. Write explanations in Simplified Chinese (for her); prompts, captions and hashtags in English.`;

const PICK_SHAPE = `{
 "ref": "ref id of the post",
 "title": "short English name of what the video is",
 "title_zh": "中文标题",
 "why_hot": "为什么火：抓住了什么点、现在处于什么阶段（中文，1-2句）",
 "storyboard": ["镜头1：……（中文，每个镜头一句，3-6个镜头）"],
 "prompts": ["English generation prompt for shot 1: subject, action, setting, camera, lighting, style", "... one per storyboard shot"],
 "style": "视觉风格（中文，如：写实电影感 / 皮克斯3D / 动漫）",
 "sound": "配乐或音效建议，没有就空字符串",
 "difficulty": 1 | 2 | 3,
 "x_status": "none" | "emerging" | "saturated",
 "caption_en": "ready-to-post X caption, under 200 chars",
 "hashtags": ["max 3, no #"],
 "similar": ["up to 2 other ref ids of very similar videos"]
}`;

// One call per slot: classify which candidates are AI-generated cat videos and pick the best N.
export async function analyzeSlot({ posts, avoid, done, skipped, saved, n }) {
  const prompt = `${BRIEF}

All posts below were published within the last 24 hours, found by keyword search or from accounts known to post AI cats. Ref ids in brackets.
${posts.map(line).join('\n') || '(none)'}

## Her taste
Already picked recently — DO NOT pick the same video or a near-identical concept: ${avoid.join(' | ') || '(none)'}
She made: ${done.join(' | ') || '(nothing yet)'}
She skipped: ${skipped.join(' | ') || '(nothing yet)'}
She saved while scrolling: ${saved.join(' | ') || '(none)'}

## Task
1. Decide for EVERY post whether it is an AI-generated cat video (cat is the main subject AND it is AI-made: caption/hashtags mention AI, Sora/Veo/Kling/Runway/Midjourney/etc., the account is a known AI-cat creator, or the content is physically impossible for a real cat). Real-cat videos and non-cat AI videos are NOT AI cats.
2. From the AI-cat posts, pick up to ${n} that are hottest and most worth recreating (prefer high score / ACCELERATING / small account going viral). Quality over quantity: fewer is fine, never pad with non-AI or weak posts.
3. For each pick write a storyboard and one English generation prompt per shot so she can make her own version (change the specifics so it is not a copy).

Return JSON only:
{"ai_refs":["every ref you judged to be an AI cat video"],"picks":[PICK...]}
where PICK is:
${PICK_SHAPE}`;

  const out = await gemini(prompt);
  return {
    aiRefs: Array.isArray(out?.ai_refs) ? out.ai_refs : [],
    picks: Array.isArray(out?.picks) ? out.picks.slice(0, n) : [],
  };
}

export async function analyzeShare({ url, text, oembed }) {
  const prompt = `${BRIEF}

She saved this post while scrolling:
URL: ${url}
Caption/title: ${oembed?.title || '(unknown)'}
Author: ${oembed?.author || '(unknown)'}
Her note: ${text || '(none)'}

You cannot watch the video; infer from caption, URL and note. Explain why it works and how she can make her own AI-cat version.
Return JSON only:
{"title":"","title_zh":"","why_hot":"中文","storyboard":["镜头1：……"],"prompts":["English prompt per shot"],"style":"","sound":"","difficulty":1,"caption_en":"","hashtags":[],"search_terms":["1-3 short English search phrases to find more videos like this"]}`;
  return gemini(prompt);
}
