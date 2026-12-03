import { config } from './config.js';
import { S, today, daysAgo } from './state.js';
import * as r2 from './r2.js';
import * as src from './collect/sources.js';
import { runActor, usage } from './collect/apify.js';
import { rescore, engagement } from './score.js';
import { classifyPosts, analyzePosts, analyzeShare } from './analyze.js';
import { checkImage, visionAvailable } from './vision.js';
import { download } from './media.js';
import * as mock from './mock.js';

// ---------- posts ----------
const isFresh = (p) => {
  const t = p.createdAt ? new Date(p.createdAt).getTime() : null;
  return t == null || Date.now() - t <= config.maxAgeHours * 3.6e6;
};

function upsert(p, sourceId) {
  if (!p.id || !p.url || !isFresh(p)) return false;
  const db = S.db;
  const key = `${p.platform}:${p.id}`;
  const now = new Date().toISOString();
  const ex = db.posts[key];
  const fromCreator = sourceId.endsWith('creators') || !!db.creators[`${p.platform}:${(p.author || '').toLowerCase()}`];
  if (ex) {
    Object.assign(ex, {
      views: p.views ?? ex.views, likes: p.likes ?? ex.likes, comments: p.comments ?? ex.comments, shares: p.shares ?? ex.shares,
      followers: p.followers ?? ex.followers, lastSeenAt: now, mediaUrl: p.mediaUrl || ex.mediaUrl, thumb: p.thumb || ex.thumb,
      fromCreator: ex.fromCreator || fromCreator,
    });
    ex.snaps = [...(ex.snaps || []), { t: now, eng: engagement(ex) }].slice(-6);
  } else {
    db.posts[key] = { ...p, key, column: 'cat', source: sourceId, fromCreator, date: today(), firstSeenAt: now, lastSeenAt: now, snaps: [{ t: now, eng: engagement(p) }] };
  }
  return true;
}

export function livePosts() {
  const cutoff = Date.now() - config.maxAgeHours * 3.6e6;
  return Object.values(S.db.posts).filter((p) => new Date(p.createdAt || p.firstSeenAt).getTime() >= cutoff);
}

// ---------- AI-cat creator list (grows by itself) ----------
function seedCreators() {
  const db = S.db;
  for (const s of config.apify.seedCreators) {
    const [platform, user] = s.split(':');
    if (platform && user) {
      const k = `${platform}:${user.toLowerCase()}`;
      db.creators[k] ||= { platform, user, hits: 1, addedAt: new Date().toISOString(), lastHitAt: new Date().toISOString(), seed: true };
    }
  }
}

function pickCreators(platform, n) {
  const list = Object.values(S.db.creators).filter((c) => c.platform === platform)
    .sort((a, b) => (a.lastScrapedAt || '').localeCompare(b.lastScrapedAt || '') || b.hits - a.hits)
    .slice(0, n);
  const now = new Date().toISOString();
  for (const c of list) c.lastScrapedAt = now;
  return list.map((c) => c.user);
}

function learnCreator(p) {
  if (!p?.author || !['tiktok', 'x', 'instagram'].includes(p.platform)) return;
  const k = `${p.platform}:${p.author.toLowerCase()}`;
  const now = new Date().toISOString();
  const c = (S.db.creators[k] ||= { platform: p.platform, user: p.author, hits: 0, addedAt: now });
  c.hits++;
  c.lastHitAt = now;
}

function pruneCreators() {
  const db = S.db;
  const stale = new Date(Date.now() - 14 * 864e5).toISOString();
  for (const [k, c] of Object.entries(db.creators)) if (!c.seed && (c.lastHitAt || '') < stale) delete db.creators[k];
  const all = Object.entries(db.creators).sort((a, b) => b[1].hits - a[1].hits);
  for (const [k] of all.slice(config.apify.maxCreators)) delete db.creators[k];
}

// ---------- Apify budget: spread what's left of the monthly cap over the remaining slots ----------
async function planBudget(log) {
  const db = S.db;
  const u = await usage(true);
  db.lastUsage = u ? { ...u, at: new Date().toISOString() } : db.lastUsage;
  const c = db.cost;
  const used = u?.usedUsd;
  if (used == null) {
    log('读不到 Apify 用量');
    return { used: null };
  }
  if (c.lastUsageUsd != null && c.itemsSinceLast > 0 && used >= c.lastUsageUsd) {
    const measured = (used - c.lastUsageUsd) / c.itemsSinceLast;
    if (measured > 0) c.perItemUsd = Math.min(0.05, Math.max(0.0001, (c.perItemUsd ?? measured) * 0.5 + measured * 0.5));
  }
  c.lastUsageUsd = used;
  c.itemsSinceLast = 0;
  const end = u.cycleEnd ? new Date(u.cycleEnd) : (() => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1)); })();
  const runsLeft = Math.max(1, Math.floor(Math.max(0, (end - Date.now()) / 864e5) * config.slots.length) + 1);
  const perItem = c.perItemUsd ?? config.apify.estCostPer1k / 1000;
  const perRun = Math.max(0, (config.apify.monthlyCapUsd - used) / runsLeft);
  const daysLeft = Math.max(1, (end - Date.now()) / 864e5);
  // spend what's left evenly: >1 = we've been under-spending -> fetch more, <1 = over-spending -> fetch less
  const factor = Math.min(2.5, Math.max(0.3, (config.apify.monthlyCapUsd - used) / daysLeft / (config.apify.monthlyCapUsd / 30)));
  log(`Apify 本周期已用 $${used.toFixed(3)} / 上限 $${config.apify.monthlyCapUsd}，剩约 ${daysLeft.toFixed(0)} 天，本轮抓取量系数 ×${factor.toFixed(2)}`);
  return { used, factor };
}

// ---------- collect ----------
export async function collect(log, opts = {}) {
  const db = S.db;
  seedCreators();
  const fetched = [];
  if (config.mock) {
    log('MOCK：使用假数据');
    fetched.push(...mock.posts().map((p) => ({ id: p.source, p })));
  } else if (!config.apify.token) {
    log('未设置 APIFY_TOKEN，无法抓取');
  } else {
    const { used, factor = 1 } = await planBudget(log);
    if (used != null && used >= config.apify.monthlyCapUsd) {
      log('Apify 本周期额度已用到上限，本次不抓取');
      return;
    }
    const hasCreators = (pl, n = 1) => Object.values(db.creators).filter((c) => c.platform === pl).length >= n;
    const ctx = { extraKeywords: db.watchTerms.slice(-3).map((w) => w.term), pickCreators, hasCreators };
    const jobs = [];
    for (const s of src.apifySources()) {
      const share = config.apify.share[s.share] || 0;
      if (!share) continue;
      if (s.hours && !(opts.slotHour != null ? s.hours.includes(opts.slotHour) : s.id !== 'ig')) continue; // IG never on manual runs
      // items per run = (monthly cap x share) / (runs per month x price per item)
      const runsPerMonth = (s.hours || config.slots).length * 30;
      const count = Math.max(5, Math.min(s.maxCount * 2, Math.floor(factor * (config.apify.monthlyCapUsd * share) / (runsPerMonth * s.unitUsd))));
      const actor = typeof s.actor === 'function' ? s.actor(ctx) : s.actor;
      const input = config.apify.inputOverride(s.id) || s.build(count, ctx);
      if (!input) continue;
      jobs.push({ id: s.id, fn: async () => (await runActor(actor, input, count, 0.5)).filter((r) => r && !r.noResults).map(s.map) });
    }
    const res = await Promise.allSettled(jobs.map((j) => j.fn()));
    res.forEach((r, i) => {
      const j = jobs[i];
      if (r.status === 'fulfilled') {
        db.cost.itemsSinceLast += r.value.length;
        fetched.push(...r.value.map((p) => ({ id: j.id, p })));
        const ages = r.value.map((p) => (p.createdAt ? (Date.now() - new Date(p.createdAt)) / 3.6e6 : null)).filter((x) => x != null).sort((a, b) => a - b);
        log(`${j.id}: ${r.value.length} 条${ages.length ? `（发布时间：最新 ${ages[0].toFixed(0)}h 前，最旧 ${ages[ages.length - 1].toFixed(0)}h 前）` : ''}`);
      } else log(`${j.id} 失败: ${String(r.reason?.message || r.reason).slice(0, 200)}`);
    });
  }
  let kept = 0, weak = 0;
  for (const { id, p } of fetched) {
    if (p.platform === 'instagram' && (p.likes || 0) < config.apify.igMinLikes) { weak++; continue; }
    if (upsert(p, id)) kept++;
  }
  log(`24 小时内的内容 ${kept} 条（丢弃旧内容 ${fetched.length - kept - weak} 条，IG 点赞不足 ${weak} 条），创作者名单 ${Object.keys(db.creators).length} 个`);
  rescore(livePosts());
}

// ---------- hot list: text check -> vision check (realistic) -> rank by climbing speed -> breakdown ----------
export async function buildList(log) {
  const db = S.db;
  const live = livePosts();
  rescore(live);

  // 1) text classification for posts we haven't judged yet (strongest first)
  const unjudged = live.filter((p) => p.aiCat == null).sort((a, b) => b.score - a.score).slice(0, 60);
  if (unjudged.length) {
    unjudged.forEach((p, i) => (p.ref = 'r' + i));
    const verdict = config.mock ? mock.classify(unjudged) : await classifyPosts(unjudged);
    const ai = new Set(verdict.ai), cartoon = new Set(verdict.cartoon);
    for (const p of unjudged) {
      p.aiCat = ai.has(p.ref);
      if (cartoon.has(p.ref)) p.realistic = false;
    }
    log(`文字判断：${unjudged.length} 条中 AI 猫 ${ai.size} 条，明显卡通 ${cartoon.size} 条`);
  }

  // 2) vision check on the strongest AI-cat candidates not yet looked at
  const needVision = live.filter((p) => p.aiCat && p.realistic == null).sort((a, b) => b.score - a.score).slice(0, config.vision.perRun);
  if (needVision.length) {
    let real = 0, toon = 0, unknown = 0;
    for (const p of needVision) {
      const v = config.mock ? mock.vision(p) : visionAvailable() ? await checkImage(p.thumb) : null;
      if (!v) { p.realistic = 'unknown'; unknown++; continue; }
      p.style = v.style;
      if (!v.cat) { p.aiCat = false; toon++; continue; }
      p.realistic = v.realistic;
      v.realistic ? real++ : toon++;
    }
    log(`看图判断：写实 ${real} 条，卡通/非猫 ${toon} 条，看不出 ${unknown} 条`);
  }

  // 3) the hot list = AI cats that are not cartoon, ranked by climbing speed
  const eligible = live.filter((p) => p.aiCat && p.realistic !== false)
    .sort((a, b) => b.score - a.score || b.likesPerHour - a.likesPerHour);
  const fresh = eligible.filter((p) => !p.listedAt).slice(0, config.newPerRun);
  const now = new Date().toISOString();
  for (const p of fresh) { p.listedAt = now; p.listDate = today(); learnCreator(p); }
  pruneCreators();

  // 4) breakdown (why hot, storyboard, prompts, caption) for newly listed posts
  if (fresh.length) {
    fresh.forEach((p, i) => (p.ref = 'r' + i));
    const tasteOf = (st) => db.taste.filter((t) => t.status === st).slice(-15).map((t) => t.title);
    try {
      const items = config.mock ? mock.items(fresh) : await analyzePosts(fresh, { done: tasteOf('done'), skipped: tasteOf('skip') });
      const byRef = Object.fromEntries(fresh.map((p) => [p.ref, p]));
      for (const it of items) if (byRef[it.ref]) { const { ref, ...rest } = it; byRef[it.ref].analysis = rest; }
    } catch (e) { log('分析失败（下轮重试）：' + e.message.slice(0, 200)); }
  }
  // retry breakdowns that failed earlier
  const missing = eligible.filter((p) => p.listedAt && !p.analysis && !fresh.includes(p)).slice(0, 8);
  if (missing.length) {
    missing.forEach((p, i) => (p.ref = 'r' + i));
    try {
      const items = config.mock ? mock.items(missing) : await analyzePosts(missing);
      const byRef = Object.fromEntries(missing.map((p) => [p.ref, p]));
      for (const it of items) if (byRef[it.ref]) { const { ref, ...rest } = it; byRef[it.ref].analysis = rest; }
    } catch { /* next run */ }
  }
  log(`热榜新增 ${fresh.length} 条（今日合计 ${Object.values(db.posts).filter((p) => p.listDate === today()).length} 条）`);
}

// ---------- make referenced videos playable: platform player first, R2 copy only if that fails ----------
async function makePlayable(t) {
  const p = config.mock ? { kind: 'embed', src: 'about:blank' } : await src.playable(t);
  if (p) { t.play = p; return; }
  await download(t);
  t.play = t.media?.status === 'ok' ? { kind: 'r2', src: t.media.src, type: t.media.type } : { kind: 'none' };
}

export async function media(log, deadline) {
  const db = S.db;
  const keep = daysAgo(config.retainDays - 1);
  const targets = [];
  // "存到本站" requests first: force an R2 copy
  for (const d of S.user.downloads || []) {
    const id = d.key + d.at;
    if (!db.downloadsDone[id] && db.posts[d.key]) { targets.push({ t: db.posts[d.key], force: true }); db.downloadsDone[id] = 1; }
  }
  for (const p of Object.values(db.posts)) if (p.listedAt && (p.listDate || p.date) >= keep) targets.push({ t: p });
  for (const s of S.user.shares) {
    const res = db.shareResults[s.id];
    if (res && s.url) targets.push({ t: Object.assign(res, { id: s.id, url: s.url, platform: res.platform || 'web', date: res.date || today() }) });
  }
  let n = 0, embeds = 0, copies = 0, fails = 0;
  for (const { t, force } of targets) {
    if (!t) continue;
    if (n >= config.media.perRunLimit || Date.now() > deadline) break;
    if (force) {
      if (t.play?.kind === 'r2') continue;
      n++;
      await download(t);
      if (t.media.status === 'ok') { t.play = { kind: 'r2', src: t.media.src, type: t.media.type }; copies++; } else fails++;
      continue;
    }
    if (t.play && t.play.kind !== 'none') continue;
    if ((t.playTries || 0) >= 2) continue;
    n++;
    t.playTries = (t.playTries || 0) + 1;
    await makePlayable(t);
    if (t.play.kind === 'embed' || t.play.kind === 'direct') embeds++;
    else if (t.play.kind === 'r2') copies++;
    else fails++;
  }
  if (n) log(`播放：外链 ${embeds} 个，存到 R2 ${copies} 个，失败 ${fails} 个`);
}

// ---------- shares from her phone ----------
const platformOf = (url) =>
  /tiktok\.com/.test(url) ? 'tiktok' : /instagram\.com/.test(url) ? 'instagram' : /(twitter|x)\.com/.test(url) ? 'x' : 'web';

export async function processShares(log) {
  const db = S.db;
  const ids = new Set(S.user.shares.map((s) => s.id));
  for (const id of Object.keys(db.shareResults)) if (!ids.has(id)) delete db.shareResults[id];
  for (const s of S.user.shares) {
    const res = (db.shareResults[s.id] ||= { platform: platformOf(s.url || ''), date: (s.createdAt || '').slice(0, 10) || today() });
    const wantRetry = s.retryAt && s.retryAt > (res.attemptAt || '');
    if ((res.status === 'done' || res.status === 'error') && !wantRetry) continue;
    res.attemptAt = new Date().toISOString();
    if (wantRetry) { res.play = null; res.media = null; res.playTries = 0; }
    try {
      if (config.mock) res.analysis = { title: 'Mock', title_zh: '示例', why_hot: '演示', storyboard: ['镜头1：演示'], prompts: ['demo prompt'], caption_en: 'demo', hashtags: [], search_terms: ['ai cat chef'] };
      else {
        const oe = s.url ? await src.oembed(s.url) : null;
        if (oe?.thumb) res.thumb = oe.thumb;
        res.analysis = await analyzeShare({ url: s.url, text: s.text, oembed: oe });
      }
      res.status = 'done';
      res.error = null;
      for (const t of res.analysis?.search_terms || []) {
        const term = String(t).toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().slice(0, 40);
        if (term && !db.watchTerms.some((w) => w.term === term)) db.watchTerms.push({ term, addedAt: new Date().toISOString() });
      }
      log(`收藏已分析：${res.analysis?.title || s.url}`);
    } catch (e) {
      res.status = 'error';
      res.error = e.message;
      log('收藏分析失败: ' + e.message);
    }
  }
  const removed = new Set(S.user.removedTerms || []);
  db.watchTerms = db.watchTerms.filter((w) => !removed.has(w.term)).slice(-20);
}

// ---------- user statuses -> taste memory (titles only, 60 days) ----------
export function syncTaste() {
  const db = S.db;
  const keep = daysAgo(config.retainDays - 1);
  const live = new Set(Object.keys(db.posts));
  const from = new Date(Date.now() - config.tasteDays * 864e5).toISOString();
  db.taste = [
    ...db.taste.filter((t) => !live.has(t.ideaId)),
    ...Object.entries(S.user.statuses || {}).filter(([id]) => live.has(id))
      .map(([id, v]) => ({ ideaId: id, title: v.title, status: v.status, at: v.at })),
  ].filter((t) => t.at >= from && t.title);
}

// ---------- retention: keep today / yesterday / day before ----------
export async function cleanup(log) {
  const db = S.db;
  const keep = daysAgo(config.retainDays - 1);
  let n = 0;
  for (const [k, p] of Object.entries(db.posts)) if ((p.listDate || p.date) < keep) { delete db.posts[k]; n++; }
  db.ideas = db.ideas.filter((i) => i.date >= keep);
  db.trends = {};
  for (const d of Object.keys(db.geminiCalls)) if (d < daysAgo(7)) delete db.geminiCalls[d];
  for (const [id, r] of Object.entries(db.shareResults)) if ((r.date || '') < keep) delete db.shareResults[id];
  db.downloadsDone = {};
  let files = 0;
  for (const key of await r2.list('media/')) {
    const d = key.split('/')[1] || '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d < keep) { await r2.del(key); files++; }
  }
  for (const key of await r2.list('view/')) {
    const m = key.match(/(\d{4}-\d{2}-\d{2})\.json$/);
    if (m && m[1] < keep) await r2.del(key);
  }
  log(`清理：删除 ${n} 条旧帖子、${files} 个旧媒体文件（保留 ${keep} 及以后）`);
}
