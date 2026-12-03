import 'dotenv/config';

const list = (v, d) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : d);
const num = (v, d) => (v !== undefined && v !== '' && !isNaN(+v) ? +v : d);
const json = (v) => {
  if (!v) return null;
  try { return JSON.parse(v); } catch { console.warn('Bad JSON in env:', v); return null; }
};
const env = process.env;

export const config = {
  tz: 'Europe/Belgrade',
  mock: env.MOCK === '1',

  // Belgrade hours when the hot list is refreshed (every 4h)
  slots: [1, 5, 9, 13, 17, 21],
  newPerRun: num(env.NEW_PER_RUN, 10),        // max new posts added to the hot list per refresh
  maxAgeHours: num(env.MAX_AGE_HOURS, 24),
  retainDays: 3,  // today + yesterday + day before
  tasteDays: 60,

  r2: {
    localDir: env.LOCAL_R2_DIR || '',
    accountId: env.R2_ACCOUNT_ID || '',
    accessKeyId: env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: env.R2_SECRET_ACCESS_KEY || '',
    bucket: env.R2_BUCKET || 'cat-radar',
  },

  apify: {
    token: env.APIFY_TOKEN || '',
    monthlyCapUsd: num(env.APIFY_MONTHLY_CAP_USD, 4.9), // free plan = $5; going over freezes the account until next cycle
    estCostPer1k: num(env.APIFY_EST_COST_PER_1K, 1.0),
    actors: {
      tiktok: env.APIFY_TIKTOK_ACTOR || 'clockworks/tiktok-scraper',          // creator profiles
      tiktokSearch: env.APIFY_TIKTOK_SEARCH_ACTOR || 'paul_44/tiktok-search', // keyword search (cheaper)
      instagram: env.APIFY_INSTAGRAM_ACTOR || 'apify/instagram-hashtag-scraper',
      instagramProfiles: env.APIFY_INSTAGRAM_PROFILE_ACTOR || 'apify/instagram-scraper',
      x: env.APIFY_X_ACTOR || 'xquik/x-tweet-scraper', // apidojo is demo-only on the free plan
    },
    // keyword search (matches caption / title, not just hashtags)
    keywords: list(env.AI_CAT_KEYWORDS, ['ai cat', 'ai cats', 'ai generated cat', 'ai kitten', 'aicat']),
    xMinFaves: num(env.X_MIN_FAVES, 30),      // loose pre-filter done by X itself (we only pay for these)
    ttMinPlays: num(env.TT_MIN_PLAYS, 20000), // TikTok: only videos with at least this many plays (filtered by the actor)
    // monthly budget split
    share: { x: num(env.SHARE_X, 0.5), tiktok: num(env.SHARE_TIKTOK, 0.3), instagram: num(env.SHARE_IG, 0.2) },
    igMinLikes: num(env.IG_MIN_LIKES, 100),   // IG can't pre-filter: applied after fetching
    igHashtags: list(env.IG_HASHTAGS, ['aicat', 'aicats', 'aicatvideo', 'aianimals']),
    // creators always followed in addition to the auto-learned list, e.g. "tiktok:someuser,x:otheruser"
    seedCreators: list(env.SEED_CREATORS, []),
    maxCreators: num(env.MAX_CREATORS, 80),
    inputOverride: (id) => json(env['APIFY_INPUT_' + id.toUpperCase()]),
  },

  // OpenAI-compatible LLM. Default: Cloudflare Workers AI (free 10k neurons/day) when CF_AI_TOKEN is set.
  llm: {
    baseUrl: env.LLM_BASE_URL || ((env.CF_ACCOUNT_ID || env.R2_ACCOUNT_ID) && env.CF_AI_TOKEN
      ? `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID || env.R2_ACCOUNT_ID}/ai/v1` : ''),
    key: env.LLM_API_KEY || env.CF_AI_TOKEN || '',
    model: env.LLM_MODEL || '@cf/openai/gpt-oss-120b',
    fallbackModel: env.LLM_FALLBACK_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  },

  // vision check on thumbnails: keep only realistic-looking cats (no cartoon / anime / 3D)
  vision: {
    models: list(env.VISION_MODELS, ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/mistralai/mistral-small-3.1-24b-instruct']),
    perRun: num(env.VISION_PER_RUN, 12),
  },

  gemini: {
    key: env.GEMINI_API_KEY || '',
    model: env.GEMINI_MODEL || 'gemini-flash-latest',
    fallbackModel: env.GEMINI_FALLBACK_MODEL || 'gemini-flash-lite-latest',
    dailyCap: num(env.GEMINI_DAILY_CAP, 40),
  },

  media: {
    maxMb: num(env.MEDIA_MAX_MB, 80),
    ytdlpPath: env.YTDLP_PATH || '',
    perRunLimit: num(env.MEDIA_PER_RUN, 25),
  },
};
