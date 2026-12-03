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
    // ---- X (70%) ----
    {
      id: 'x_search', platform: 'x', weight: w('X_SEARCH', 0.55), actor: a.actors.x, map: fromX,
      build: (count, ctx) => {
        const extra = ctx.extraKeywords.map((k) => `"${k}"`).join(' OR ');
        return {
          searchTerms: [`(${q}${extra ? ' OR ' + extra : ''}) filter:videos min_faves:${a.xMinFaves} -filter:replies since:${sinceDate()}`],
          sort: 'Top', maxItems: count,
        };
      },
    },
    {
      id: 'x_creators', platform: 'x', weight: w('X_CREATORS', 0.15), actor: a.actors.x, map: fromX,
      build: (count, ctx) => {
        const users = ctx.pickCreators('x', 15);
        if (!users.length) return null;
        return { searchTerms: [`(${users.map((u) => 'from:' + u).join(' OR ')}) filter:videos min_faves:${Math.ceil(a.xMinFaves / 2)} since:${sinceDate()}`], sort: 'Latest', maxItems: count };
      },
    },
    // ---- Instagram (30%) — no server-side like filter, so it's the pricier source ----
    {
      id: 'ig_tags', platform: 'instagram', weight: w('IG_TAGS', 0.2), actor: a.actors.instagram, map: fromInstagram,
      build: (count) => ({ hashtags: a.igHashtags, resultsLimit: Math.max(3, Math.ceil(count / a.igHashtags.length)) }),
    },
    {
      id: 'ig_creators', platform: 'instagram', weight: w('IG_CREATORS', 0.1), actor: a.actors.instagramProfiles, map: fromInstagram,
      build: (count, ctx) => {
        const users = ctx.pickCreators('instagram', Math.max(1, Math.floor(count / 3)));
        if (!users.length) return null;
        return { directUrls: users.map((u) => `https://www.instagram.com/${u}/`), resultsType: 'posts', resultsLimit: Math.max(2, Math.floor(count / users.length)), onlyPostsNewerThan: '1 day' };
      },
    },
    // ---- TikTok: off by default (WEIGHT_TT_SEARCH / WEIGHT_TT_CREATORS to enable) ----
    {
      id: 'tt_search', platform: 'tiktok', weight: w('TT_SEARCH', 0), actor: a.actors.tiktokSearch, map: fromTikTok,
      build: (count, ctx) => {
        const queries = [...new Set([...kw, ...ctx.extraKeywords])];
        return { keywords: queries, dateRange: 'today', sortType: 'MOST_LIKED', maxItems: Math.max(2, Math.ceil(count / queries.length)), location: 'US', minPlayCount: 10000 };
      },
    },
    {
      id: 'tt_creators', platform: 'tiktok', weight: w('TT_CREATORS', 0), actor: a.actors.tiktok, map: fromTikTok,
      build: (count, ctx) => {
        const users = ctx.pickCreators('tiktok', Math.max(1, Math.floor(count / 3)));
        if (!users.length) return null;
        return { profiles: users, resultsPerPage: Math.max(2, Math.floor(count / users.length)), profileSorting: 'latest', oldestPostDateUnified: '2', excludePinnedPosts: true, ...TT_FLAGS };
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
