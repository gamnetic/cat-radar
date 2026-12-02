import { config } from './config.js';
import { S, today } from './state.js';

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

export const geminiCallsToday = () => S.db.geminiCalls[today()] || 0;

async function callModel(model, prompt) {
  const res = await fetch(`${API}/${model}:generateContent?key=${config.gemini.key}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    const err = new Error(`Gemini(${model}) HTTP ${res.status}: ${t.slice(0, 250)}`);
    err.status = res.status;
    throw err;
  }
  const j = await res.json();
  return (j?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
}

async function gemini(prompt) {
  if (!config.gemini.key) throw new Error('GEMINI_API_KEY 未设置');
  const db = S.db;
  const d = today();
  if ((db.geminiCalls[d] || 0) >= config.gemini.dailyCap) throw new Error(`今天 Gemini 已调用 ${config.gemini.dailyCap} 次，达到上限`);
  db.geminiCalls[d] = (db.geminiCalls[d] || 0) + 1;
  let text;
  try {
    text = await callModel(config.gemini.model, prompt);
  } catch (e) {
    // quota exhausted / model retired -> try the lighter model once
    if (![429, 404, 403].includes(e.status) || !config.gemini.fallbackModel) throw e;
    text = await callModel(config.gemini.fallbackModel, prompt);
  }
  return parseJson(text);
}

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
