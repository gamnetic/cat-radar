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

  // local hours when a new batch of ideas is published (collect + analyze run together)
  slots: [5, 11, 17, 21],
  ideasPerSlot: num(env.IDEAS_PER_SLOT, 3),
  maxAgeHours: num(env.MAX_AGE_HOURS, 24),
  retainDays: 3,  // today + yesterday + day before
  tasteDays: 60,

  r2: {
    localDir: env.LOCAL_R2_DIR || '',           // for local testing only
    accountId: env.R2_ACCOUNT_ID || '',
    accessKeyId: env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: env.R2_SECRET_ACCESS_KEY || '',
    bucket: env.R2_BUCKET || 'cat-radar',
  },

  apify: {
    token: env.APIFY_TOKEN || '',
    monthlyCapUsd: num(env.APIFY_MONTHLY_CAP_USD, 4.6),
    estCostPer1k: num(env.APIFY_EST_COST_PER_1K, 1.0),
    split: { cat: num(env.SPLIT_CAT, 0.6), meme: num(env.SPLIT_MEME, 0.4) },
    actors: {
      tiktok: env.APIFY_TIKTOK_ACTOR || 'clockworks/tiktok-scraper',
      instagram: env.APIFY_INSTAGRAM_ACTOR || 'apify/instagram-hashtag-scraper',
      x: env.APIFY_X_ACTOR || 'apidojo/tweet-scraper',
    },
    catTiktokTags: list(env.CAT_TIKTOK_HASHTAGS, ['cat', 'catsoftiktok', 'funnycat']),
    catIgTags: list(env.CAT_IG_HASHTAGS, ['catsofinstagram', 'catreels', 'funnycats']),
    catXQuery: env.CAT_X_QUERY || '(cat OR cats OR kitten) filter:media min_faves:200 -filter:replies',
    memeTiktokTags: list(env.MEME_TIKTOK_HASHTAGS, ['meme', 'trend', 'viral', 'funny']),
    memeXQuery: env.MEME_X_QUERY || '(meme OR trend OR "pov") filter:media min_faves:3000 -filter:replies lang:en',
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

  reddit: { clientId: env.REDDIT_CLIENT_ID || '', clientSecret: env.REDDIT_CLIENT_SECRET || '' },

  gemini: {
    key: env.GEMINI_API_KEY || '',
    model: env.GEMINI_MODEL || 'gemini-flash-latest',
    fallbackModel: env.GEMINI_FALLBACK_MODEL || 'gemini-flash-lite-latest',
    dailyCap: num(env.GEMINI_DAILY_CAP, 15),
  },

  media: {
    maxMb: num(env.MEDIA_MAX_MB, 80),
    ytdlpPath: env.YTDLP_PATH || '',
    perRunLimit: num(env.MEDIA_PER_RUN, 40),
  },
};
