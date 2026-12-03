import * as cheerio from 'cheerio';
import { config } from '../config.js';
import { fromTikTok, fromInstagram, fromX } from './normalize.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function fetchText(url, opts = {}) {
  const r = await fetch(url, {
    method: opts.method || 'GET',
    headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...(opts.headers || {}) },
    signal: AbortSignal.timeout(opts.timeout || 30_000),
    redirect: 'follow',
  });
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}`);
  return r.text();
}

const sinceDate = () => new Date(Date.now() - 864e5).toISOString().slice(0, 10);
const TT_FLAGS = { shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadSubtitles: false, shouldDownloadSlideshowImages: false };

// Budget shares (sum = 1). Override with env WEIGHT_TT_SEARCH / WEIGHT_X_SEARCH ... (each actor start costs money, so few sources is cheaper)
const w = (id, d) => (process.env['WEIGHT_' + id] !== undefined && process.env['WEIGHT_' + id] !== '' ? +process.env['WEIGHT_' + id] : d);
// Creator sources fall back to search when the list is still empty.
// build(count, ctx) -> actor input | null (null = skip this run)
export function apifySources() {
  const a = config.apify;
  const kw = a.keywords;
  const q = kw.map((k) => (k.includes(' ') ? `"${k}"` : k)).join(' OR ');
  return [
    // Budget: monthly cap x share / (runs per month x estimated price per item) => items per run.
    // ---- X (50%): one combined query per refresh (cat words AND ai words, plus learned creators) ----
    {
      id: 'x_search', platform: 'x', share: 'x', unitUsd: 0.00025, maxCount: 60, actor: a.actors.x, map: fromX,
      build: (count, ctx) => {
        const extra = ctx.extraKeywords.map((k) => `"${k}"`);
        const users = ctx.pickCreators('x', 15).map((u) => 'from:' + u);
        const core = `(cat OR cats OR kitten OR kitty) (ai OR sora OR veo OR kling OR hailuo OR runway OR midjourney OR aiart OR aivideo OR "ai generated"${extra.length ? ' OR ' + extra.join(' OR ') : ''})`;
        const who = users.length ? ` OR (${users.join(' OR ')})` : '';
        const since = Math.floor(Date.now() / 1000) - 86400;
        return { searchTerms: [`(${core}${who}) filter:videos min_faves:${a.xMinFaves} -filter:replies since_time:${since}`], queryType: 'Top', maxItems: count };
      },
    },
    // ---- TikTok (30%): keyword search, today only, most liked first, min plays enforced by the actor ----
    {
      id: 'tt_search', platform: 'tiktok', share: 'tiktok', unitUsd: 0.001, maxCount: 40, hours: [1, 9, 17], actor: a.actors.tiktokSearch, map: fromTikTok,
      build: (count, ctx) => {
        const queries = [...new Set([...kw, ...ctx.extraKeywords])];
        return { keywords: queries, dateRange: 'today', sortType: 'MOST_LIKED', minPlayCount: a.ttMinPlays, maxItems: Math.max(2, Math.ceil(count / queries.length)), location: 'US' };
      },
    },
    // ---- Instagram (20%): once a day. Creators (only posts from the last day) once we know some, else hashtags ----
    {
      id: 'ig', platform: 'instagram', share: 'instagram', unitUsd: 0.003, maxCount: 30, hours: [13],
      actor: (ctx) => (ctx.hasCreators('instagram', 5) ? a.actors.instagramProfiles : a.actors.instagram), map: fromInstagram,
      build: (count, ctx) => {
        if (ctx.hasCreators('instagram', 5)) {
          const users = ctx.pickCreators('instagram', Math.min(15, count));
          return { directUrls: users.map((u) => `https://www.instagram.com/${u}/`), resultsType: 'posts', resultsLimit: 2, onlyPostsNewerThan: '1 day' };
        }
        return { hashtags: a.igHashtags, resultsLimit: Math.max(2, Math.ceil(count / a.igHashtags.length)) };
      },
    },
  ];
}


// ---------- can this post be shown with the platform's own player? ----------
// returns { kind:'embed'|'direct', src } or null (=> fall back to downloading into R2)
export async function playable(p) {
  try {
    if (p.platform === 'x') {
      if (p.mediaUrl && /video\.twimg\.com|pbs\.twimg\.com/.test(p.mediaUrl)) {
        const r = await fetch(p.mediaUrl, { method: 'HEAD', signal: AbortSignal.timeout(15_000) });
        if (r.ok) return { kind: 'direct', src: p.mediaUrl, type: p.mediaType || 'video' };
      }
      await fetchText(`https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(p.url)}`);
      return { kind: 'embed', src: `https://platform.twitter.com/embed/Tweet.html?id=${p.id}&dnt=true` };
    }
    if (p.platform === 'tiktok') {
      const j = JSON.parse(await fetchText(`https://www.tiktok.com/oembed?url=${encodeURIComponent(p.url)}`));
      const id = j.embed_product_id || p.id;
      return { kind: 'embed', src: `https://www.tiktok.com/embed/v2/${id}` };
    }
    if (p.platform === 'instagram') {
      const code = (p.url || '').match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/)?.[1];
      if (!code) return null;
      const html = await fetchText(`https://www.instagram.com/p/${code}/embed/captioned/`);
      if (/EmbedIsBroken|This post is unavailable|isn't available/i.test(html)) return null;
      return { kind: 'embed', src: `https://www.instagram.com/p/${code}/embed/` };
    }
  } catch {
    return null;
  }
  return null;
}

// ---------- oEmbed for shared links ----------
export async function oembed(url) {
  try {
    let endpoint = null;
    if (/tiktok\.com/.test(url)) endpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`;
    else if (/(twitter|x)\.com/.test(url)) endpoint = `https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(url)}`;
    if (!endpoint) return null;
    const j = JSON.parse(await fetchText(endpoint));
    const text = j.title || (j.html ? cheerio.load(j.html)('p').text() : '');
    return { title: text, author: j.author_name, thumb: j.thumbnail_url || null };
  } catch {
    return null;
  }
}
