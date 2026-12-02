import * as cheerio from 'cheerio';
import { config } from '../config.js';
import { fromTikTok, fromInstagram, fromX, fromReddit } from './normalize.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function fetchText(url, opts = {}) {
  const r = await fetch(url, {
    headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...(opts.headers || {}) },
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}`);
  return r.text();
}

const sinceDate = () => new Date(Date.now() - 864e5).toISOString().slice(0, 10);
const perTag = (count, tags) => Math.max(3, Math.ceil(count / tags.length));

// ---------- Apify sources ----------
// weight = share of that column's budget
// build(count, extraTags) -> actor input
export function apifySources() {
  const a = config.apify;
  return [
    {
      id: 'cat_tiktok', column: 'cat', platform: 'tiktok', weight: 0.45, actor: a.actors.tiktok, map: fromTikTok,
      build: (count, extra = []) => {
        const hashtags = [...new Set([...a.catTiktokTags, ...extra])];
        return { hashtags, resultsPerPage: perTag(count, hashtags), ...TT_FLAGS };
      },
    },
    {
      id: 'cat_instagram', column: 'cat', platform: 'instagram', weight: 0.25, actor: a.actors.instagram, map: fromInstagram,
      build: (count) => ({ hashtags: a.catIgTags, resultsLimit: perTag(count, a.catIgTags) }),
    },
    {
      id: 'cat_x', column: 'cat', platform: 'x', weight: 0.3, actor: a.actors.x, map: fromX,
      build: (count) => ({ searchTerms: [`${a.catXQuery} since:${sinceDate()}`], sort: 'Top', maxItems: count }),
    },
    {
      id: 'meme_tiktok', column: 'meme', platform: 'tiktok', weight: 0.6, actor: a.actors.tiktok, map: fromTikTok,
      build: (count) => ({ hashtags: a.memeTiktokTags, resultsPerPage: perTag(count, a.memeTiktokTags), ...TT_FLAGS }),
    },
    {
      id: 'meme_x', column: 'meme', platform: 'x', weight: 0.4, actor: a.actors.x, map: fromX,
      build: (count) => ({ searchTerms: [`${a.memeXQuery} since:${sinceDate()}`], sort: 'Top', maxItems: count }),
    },
  ];
}

const TT_FLAGS = {
  shouldDownloadVideos: false,
  shouldDownloadCovers: false,
  shouldDownloadSubtitles: false,
  shouldDownloadSlideshowImages: false,
};

// ---------- Free sources ----------

// Reddit blocks anonymous requests from cloud IPs (GitHub Actions). With a free Reddit "script" app
// (REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET) we use the official OAuth API instead.
let redditToken = null;
async function redditAuth() {
  const { clientId, clientSecret } = config.reddit;
  if (!clientId || !clientSecret) return null;
  if (redditToken) return redditToken;
  const r = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'),
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': 'cat-radar/1.0 (personal trend tool)',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`Reddit OAuth HTTP ${r.status}`);
  redditToken = (await r.json()).access_token;
  return redditToken;
}

async function reddit(subs, column, limit = 40) {
  const token = await redditAuth();
  const path = `/r/${subs}/top?t=day&limit=${limit}&raw_json=1`;
  const text = token
    ? await fetchText(`https://oauth.reddit.com${path}`, { headers: { authorization: `Bearer ${token}`, 'user-agent': 'cat-radar/1.0 (personal trend tool)' } })
    : await fetchText(`https://www.reddit.com${path.replace('/top?', '/top.json?')}`);
  const j = JSON.parse(text);
  return (j?.data?.children || [])
    .map((c) => c.data)
    .filter((d) => !d.over_18 && !d.stickied)
    .map((d) => ({ ...fromReddit(d), column, _sub: d.subreddit }))
    .filter((p) => p.mediaType) // only posts with a picture / gif / video
    .filter((p) => column !== 'cat' || p._sub !== 'aww' || /cat|kitt|meow|purr/i.test(p.text));
}

export const redditCats = () =>
  reddit('cats+aww+catvideos+catgifs+IllegallySmolCats+Catswhoyell+catsareassholes+StuffOnCats+CatsBeingCats', 'cat');

export const redditMemes = () =>
  reddit('memes+MemeVideos+funnyvideos+TikTokCringe+Unexpected', 'meme', 40);

// text-only trend signals: [{ term, source, traffic? }]
export async function googleTrends() {
  const out = [];
  for (const geo of ['US', 'GB']) {
    const xml = await fetchText(`https://trends.google.com/trending/rss?geo=${geo}`);
    const re = /<item>[\s\S]*?<title>([\s\S]*?)<\/title>(?:[\s\S]*?<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>)?/g;
    let m;
    let k = 0;
    while ((m = re.exec(xml)) && k++ < 20) out.push({ term: decode(m[1]), traffic: m[2] ? decode(m[2]) : null, source: `Google ${geo}` });
  }
  return out;
}

export async function xTrends() {
  const out = [];
  for (const [label, p] of [['X 全球', ''], ['X 美国', 'united-states/']]) {
    const $ = cheerio.load(await fetchText(`https://trends24.in/${p}`));
    $('.trend-card').first().find('li a').each((i, el) => {
      if (i < 25) out.push({ term: $(el).text().trim(), source: label });
    });
  }
  return out.filter((t) => t.term);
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

function decode(s) {
  return s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}
