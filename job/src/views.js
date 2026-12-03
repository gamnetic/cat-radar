// Pre-computed JSON views for the website, so Pages Functions only stream files (no parsing = no CPU limits).
import { config } from './config.js';
import { S, daysAgo } from './state.js';
import * as r2 from './r2.js';
import { geminiCallsToday, lastModel } from './analyze.js';

const slim = (p) => p && ({
  key: p.key, platform: p.platform, url: p.url, text: (p.text || '').slice(0, 300), author: p.author,
  views: p.views, likes: p.likes, followers: p.followers, ageHours: p.ageHours, createdAt: p.createdAt,
  score: p.score, hot: p.hot, likesPerHour: p.likesPerHour, recentPerHour: p.recentPerHour, accel: p.accel,
  thumb: p.thumb, mediaType: p.mediaType, play: p.play || null, realistic: p.realistic ?? null, style: p.style || null,
  fromCreator: !!p.fromCreator, listedAt: p.listedAt || null, analysis: p.analysis || null,
});

const putJson = (key, obj) => r2.put(key, JSON.stringify(obj), 'application/json');

export async function writeViews() {
  const db = S.db;
  for (let n = 0; n < config.retainDays; n++) {
    const date = daysAgo(n);
    const list = Object.values(db.posts).filter((p) => p.listDate === date)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.likesPerHour ?? 0) - (a.likesPerHour ?? 0))
      .map(slim);
    await putJson(`view/list-${date}.json`, { date, posts: list });
  }

  await putJson('view/shares.json', db.shareResults);

  await putJson('view/status.json', {
    updatedAt: new Date().toISOString(),
    mock: config.mock,
    slots: config.slots,
    newPerRun: config.newPerRun,
    thresholds: { xMinFaves: config.apify.xMinFaves, igMinLikes: config.apify.igMinLikes },
    runs: [...db.runs].reverse().slice(0, 10),
    apify: { configured: !!config.apify.token, usage: db.lastUsage, capUsd: config.apify.monthlyCapUsd, perItemUsd: db.cost.perItemUsd },
    keywords: config.apify.keywords,
    creators: Object.values(db.creators).sort((a, b) => b.hits - a.hits).map((c) => ({ platform: c.platform, user: c.user, hits: c.hits })),
    gemini: { configured: !!config.gemini.key || !!(config.llm.baseUrl && config.llm.key), model: lastModel || (config.llm.key ? config.llm.model : config.gemini.model), callsToday: geminiCallsToday(), cap: config.gemini.dailyCap },
    watchTerms: db.watchTerms,
    lastManualAt: db.lastManualAt,
  });
}
