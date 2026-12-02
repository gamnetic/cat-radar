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
  const text = (p.text || '').replace(/\s+/g, ' ').slice(0, 170);
  return `[${p.ref}] ${p.platform} ${p.mediaType || ''} | score ${p.score}${p.hot ? ' | ACCELERATING' : ''} | views ${fmt(p.views)} | likes ${fmt(p.likes)} | ${p.ageHours}h old | followers ${fmt(p.followers)} | sound: ${p.music || '-'} | "${text}"`;
}

const BRIEF = `You are the content strategist for a cat-focused X (Twitter) account. The owner films her OWN cat(s) at home.
She spots a fresh viral format or meme and re-enacts it with her own cat. X only pays for ORIGINAL content, so every idea must be something she can film herself.
Audience: global, English-speaking. Write explanations in Simplified Chinese (for her); captions and hashtags in natural, punchy English for X.`;

const IDEA_SHAPE = `{
 "title": "short English name of the format/meme",
 "title_zh": "中文名",
 "why_hot": "为什么火、现在处于什么阶段（中文，1-2句）",
 "cat_version": "具体怎么用自己的猫拍：镜头、道具、怎么引导猫、剪辑节奏（中文，3-5句）",
 "sound": "配乐/音效，没有就空字符串",
 "difficulty": 1 | 2 | 3,
 "x_status": "none" | "emerging" | "saturated",
 "caption_en": "ready-to-post X caption, under 200 chars",
 "hashtags": ["max 3, no #"],
 "refs": ["ref ids of example posts from the lists, best first, max 3"]
}`;

export async function analyzeSlot({ cat, meme, trends, avoid, done, skipped, saved, n }) {
  const prompt = `${BRIEF}

All posts below were published within the last 24 hours. Ref ids in brackets.

## A. Cat posts (TikTok / Instagram / X / Reddit)
${cat.map(line).join('\n') || '(none)'}

## B. General viral memes / trends posts (not cat-specific)
${meme.map(line).join('\n') || '(none)'}

## C. Trending search terms / X trends right now (text only)
${trends.map((t) => `- ${t.term}${t.traffic ? ' (' + t.traffic + ')' : ''} [${t.source}]`).join('\n') || '(none)'}

## Her taste
Already suggested recently — DO NOT repeat these or close variants: ${avoid.join(' | ') || '(none)'}
She filmed: ${done.join(' | ') || '(nothing yet)'}
She skipped: ${skipped.join(' | ') || '(nothing yet)'}
She saved while scrolling: ${saved.join(' | ') || '(none)'}

## Task
Produce two separate lists:
"cat": up to ${n} ideas from list A — repeatable cat FORMATS (same sound / gag structure / caption template). Skip one-off moments that can't be recreated on purpose.
"meme": up to ${n} ideas from lists B and C — non-cat memes/trends that can be re-enacted funnily or cutely with a house cat. Skip news, politics, tragedies, sports results, celebrity gossip. refs must point to list B posts showing the original meme (empty if it only came from C).
Quality over quantity: return FEWER than ${n} (even 0) if there aren't enough genuinely good, fresh ideas. Never pad.
Judge x_status from the X posts in the lists ("none" = no cat version on X yet, "emerging" = 1-2, "saturated" = many). Prefer early, easy-to-film, fits her taste. Posts marked ACCELERATING are growing fast right now.

Return JSON only: {"cat":[IDEA...],"meme":[IDEA...]} where IDEA is:
${IDEA_SHAPE}`;

  const out = await gemini(prompt);
  return {
    cat: Array.isArray(out?.cat) ? out.cat.slice(0, n) : [],
    meme: Array.isArray(out?.meme) ? out.meme.slice(0, n) : [],
  };
}

export async function analyzeShare({ url, text, oembed }) {
  const prompt = `${BRIEF}

She saved this post while scrolling:
URL: ${url}
Caption/title: ${oembed?.title || '(unknown)'}
Author: ${oembed?.author || '(unknown)'}
Her note: ${text || '(none)'}

You cannot watch the video; infer from caption, URL and note. Identify the meme/format and how she can make her own cat version.
Return JSON only:
{"title":"","title_zh":"","why_hot":"中文","cat_version":"中文，3-5句","sound":"","difficulty":1,"caption_en":"","hashtags":[],"search_terms":["1-3 single-word TikTok hashtags (no #) to find more of this format"]}`;
  return gemini(prompt);
}
