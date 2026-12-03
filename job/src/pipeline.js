import { config } from './config.js';
import { S, today, daysAgo } from './state.js';
import * as r2 from './r2.js';
import * as src from './collect/sources.js';
import { runActor, usage } from './collect/apify.js';
import { rescore, engagement } from './score.js';
import { analyzeSlot, analyzeShare } from './analyze.js';
import { download } from './media.js';
import * as mock from './mock.js';

// Reddit blocks GitHub's IPs unless OAuth credentials are configured -> skip it quietly otherwise
const redditOn = () => !!(config.reddit.clientId && config.reddit.clientSecret) || !!config.r2.localDir;

// ---------- posts ----------
const isFresh = (p) => {
  const t = p.createdAt ? new Date(p.createdAt).getTime() : null;
  return t == null || Date.now() - t <= config.maxAgeHours * 3.6e6;
};

function upsert(p, column) {
  if (!p.id || !p.url || !isFresh(p)) return false;
  const db = S.db;
  const key = `${p.platform}:${p.id}`;
  const now = new Date().toISOString();
  const ex = db.posts[key];
  if (ex) {
    Object.assign(ex, {
      views: p.views ?? ex.views, likes: p.likes ?? ex.likes, comments: p.comments ?? ex.comments, shares: p.shares ?? ex.shares,
      followers: p.followers ?? ex.followers, lastSeenAt: now, mediaUrl: p.mediaUrl || ex.mediaUrl, thumb: p.thumb || ex.thumb,
    });
    ex.snaps = [...(ex.snaps || []), { t: now, eng: engagement(ex) }].slice(-6);
  } else {
    db.posts[key] = { ...p, key, column, date: today(), firstSeenAt: now, lastSeenAt: now, snaps: [{ t: now, eng: engagement(p) }] };
  }
  return true;
}

export function livePosts() {
  const cutoff = Date.now() - config.maxAgeHours * 3.6e6;
  return Object.values(S.db.posts).filter((p) => new Date(p.createdAt || p.firstSeenAt).getTime() >= cutoff);
}

// ---------- Apify budget: spread what's left of the monthly cap over the remaining slots ----------
async function planBudget(log) {
  const db = S.db;
  const u = await usage(true);
  db.lastUsage = u ? { ...u, at: new Date().toISOString() } : db.lastUsage;
  const c = db.cost;
  const used = u?.usedUsd;
  if (used == null) {
    log('读不到 Apify 用量，本次按保守预算 $0.03');
    return { perRun: 0.03, perItem: c.perItemUsd ?? config.apify.estCostPer1k / 1000 };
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
  log(`Apify 已用 $${used.toFixed(3)} / 上限 $${config.apify.monthlyCapUsd}，本周期约剩 ${runsLeft} 轮，本轮预算 $${perRun.toFixed(3)}，每条约 $${perItem.toFixed(4)}`);
  return { perRun, perItem };
}

// ---------- jobs ----------
async function refreshTrends(log) {
  const out = [];
  for (const [name, fn] of [['Google Trends', src.googleTrends], ['X 趋势', src.xTrends]]) {
    try { out.push(...(await fn())); } catch (e) { log(`${name} 失败: ${e.message}`); }
  }
  if (out.length) S.db.trends[today()] = out;
}

export async function collect(log) {
  const db = S.db;
  const fetched = [];
  if (config.mock) {
    log('MOCK：使用假数据');
    fetched.push(...mock.posts().map((p) => ({ col: p.column, p })));
  } else {
    const jobs = [];
    if (!config.apify.token) log('未设置 APIFY_TOKEN，只抓免费数据源');
    else {
      const { perRun, perItem } = await planBudget(log);
      const extra = db.watchTerms.slice(-3).map((w) => w.term);
      for (const s of src.apifySources()) {
        const budget = perRun * config.apify.split[s.column] * s.weight;
        const count = Math.min(200, Math.floor(budget / perItem)); // maxItems is the real cost cap
        if (count < 5) { log(`${s.id}: 预算不足，跳过`); continue; }
        const input = config.apify.inputOverride(s.id) || s.build(count, extra);
        jobs.push({ name: s.id, col: s.column, apify: true,
          fn: async () => (await runActor(s.actor, input, count, Math.max(0.5, budget * 1.3))).map(s.map) });
      }
    }
    if (redditOn()) {
      jobs.push({ name: 'reddit_cat', col: 'cat', fn: src.redditCats });
      jobs.push({ name: 'reddit_meme', col: 'meme', fn: src.redditMemes });
    }
    const res = await Promise.allSettled(jobs.map((j) => j.fn()));
    res.forEach((r, i) => {
      const j = jobs[i];
      if (r.status === 'fulfilled') {
        if (j.apify) db.cost.itemsSinceLast += r.value.length;
        fetched.push(...r.value.map((p) => ({ col: j.col, p })));
        log(`${j.name}: ${r.value.length} 条`);
      } else log(`${j.name} 失败: ${r.reason?.message || r.reason}`);
    });
    await refreshTrends(log);
  }
  let kept = 0;
  for (const { col, p } of fetched) if (upsert(p, col)) kept++;
  log(`24 小时内的内容 ${kept} 条（丢弃旧内容 ${fetched.length - kept} 条）`);
  rescore(livePosts());
}

export async function collectFree(log) {
  if (config.mock) return log('MOCK：跳过免费源');
  const fetched = [];
  for (const [name, col, fn] of redditOn() ? [['reddit_cat', 'cat', src.redditCats], ['reddit_meme', 'meme', src.redditMemes]] : []) {
    try { fetched.push(...(await fn()).map((p) => ({ col, p }))); } catch (e) { log(`${name} 失败: ${e.message}`); }
  }
  await refreshTrends(log);
  let kept = 0;
  for (const { col, p } of fetched) if (upsert(p, col)) kept++;
  rescore(livePosts());
  log(`免费源更新 ${kept} 条`);
}

const TAKE = {
  cat: { tiktok: 15, instagram: 10, x: 12, reddit: 12 },
  meme: { tiktok: 20, x: 12, reddit: 12 },
};

export async function analyze(log, slot) {
  const db = S.db;
  const live = livePosts();
  rescore(live);
  const pick = (col) => Object.entries(TAKE[col]).flatMap(([plat, n]) =>
    live.filter((p) => p.column === col && p.platform === plat).sort((a, b) => b.score - a.score).slice(0, n));
  const cat = pick('cat');
  const meme = pick('meme');
  const refMap = {};
  [...cat, ...meme].forEach((p, i) => { p.ref = 'r' + i; refMap[p.ref] = p.key; });
  const trends = (db.trends[today()] || db.trends[daysAgo(1)] || []).slice(0, 50);
  log(`候选：猫 ${cat.length} 条，热梗 ${meme.length} 条，热搜词 ${trends.length} 个`);
  if (!cat.length && !meme.length && !trends.length) return log('没有可用数据，跳过出选题');

  const avoid = [...new Set([...db.ideas.map((i) => i.title), ...db.taste.slice(-40).map((t) => t.title)])].slice(-80);
  const tasteOf = (s) => db.taste.filter((t) => t.status === s).slice(-15).map((t) => t.title);
  const saved = Object.values(db.shareResults).filter((r) => r.analysis?.title).slice(-10).map((r) => r.analysis.title);
  const n = config.ideasPerSlot;
  const out = config.mock
    ? mock.ideas(cat, meme, n)
    : await analyzeSlot({ cat, meme, trends, avoid, done: tasteOf('done'), skipped: tasteOf('skip'), saved, n });

  const now = new Date().toISOString();
  for (const column of ['cat', 'meme']) {
    (out[column] || []).forEach((idea, i) => {
      const refs = (idea.refs || []).map((r) => refMap[r]).filter(Boolean).slice(0, 3);
      db.ideas.push({ ...idea, refs, id: `${today()}-${slot.replace(':', '')}-${column}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        date: today(), slot, column, createdAt: now });
    });
  }
  log(`生成选题：猫 ${(out.cat || []).length} 个，热梗 ${(out.meme || []).length} 个`);
}

// ---------- media downloads (idea refs, on-demand requests, shares) ----------
export async function downloads(log, deadline) {
  const db = S.db;
  const keep = daysAgo(config.retainDays - 1);
  const targets = [];
  for (const i of db.ideas) if (i.date >= keep) for (const k of i.refs || []) targets.push(db.posts[k]);
  for (const d of S.user.downloads || []) if (!db.downloadsDone[d.key + d.at]) { targets.push(db.posts[d.key]); db.downloadsDone[d.key + d.at] = 1; }
  for (const s of S.user.shares) {
    const res = db.shareResults[s.id];
    if (res && s.url) targets.push(Object.assign(res, { id: s.id, url: s.url, platform: res.platform || 'web', date: res.date || today() }));
  }
  const todo = [...new Set(targets.filter(Boolean))].filter((t) => !t.media || t.media.status !== 'ok' && !(t.media.status === 'error' && t.media.tries >= 2));
  let ok = 0, fail = 0;
  for (const t of todo.slice(0, config.media.perRunLimit)) {
    if (Date.now() > deadline) break;
    const tries = (t.media?.tries || 0) + 1;
    await download(t);
    if (t.media.status === 'ok') ok++; else { fail++; t.media.tries = tries; }
  }
  if (todo.length) log(`媒体下载：成功 ${ok}，失败 ${fail}，待下载 ${Math.max(0, todo.length - ok - fail)}`);
}

// ---------- shares from her phone ----------
const platformOf = (url) =>
  /tiktok\.com/.test(url) ? 'tiktok' : /instagram\.com/.test(url) ? 'instagram' : /(twitter|x)\.com/.test(url) ? 'x'
    : /reddit\.com|redd\.it/.test(url) ? 'reddit' : 'web';

export async function processShares(log) {
  const db = S.db;
  const ids = new Set(S.user.shares.map((s) => s.id));
  for (const id of Object.keys(db.shareResults)) if (!ids.has(id)) delete db.shareResults[id];
  for (const s of S.user.shares) {
    const res = (db.shareResults[s.id] ||= { platform: platformOf(s.url || ''), date: (s.createdAt || '').slice(0, 10) || today() });
    const wantRetry = s.retryAt && s.retryAt > (res.attemptAt || '');
    if (res.status === 'done' && !wantRetry) continue;
    if (res.status === 'error' && !wantRetry) continue;
    res.attemptAt = new Date().toISOString();
    if (wantRetry && res.media?.status === 'error') res.media = null;
    try {
      if (config.mock) res.analysis = { title: 'Mock meme', title_zh: '示例梗', why_hot: '演示', cat_version: '演示', caption_en: 'demo', hashtags: [], search_terms: ['catdemo'] };
      else {
        const oe = s.url ? await src.oembed(s.url) : null;
        if (oe?.thumb) res.thumb = oe.thumb;
        res.analysis = await analyzeShare({ url: s.url, text: s.text, oembed: oe });
      }
      res.status = 'done';
      res.error = null;
      for (const t of res.analysis?.search_terms || []) {
        const term = String(t).replace(/[^a-z0-9_]/gi, '').toLowerCase();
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
  const live = new Set(db.ideas.filter((i) => i.date >= keep).map((i) => i.id));
  const from = new Date(Date.now() - config.tasteDays * 864e5).toISOString();
  db.taste = [
    ...db.taste.filter((t) => !live.has(t.ideaId)),
    ...Object.entries(S.user.statuses || {}).filter(([id]) => live.has(id))
      .map(([id, v]) => ({ ideaId: id, title: v.title, column: v.column, status: v.status, at: v.at })),
  ].filter((t) => t.at >= from && t.title);
}

// ---------- retention: keep today / yesterday / day before ----------
export async function cleanup(log) {
  const db = S.db;
  const keep = daysAgo(config.retainDays - 1);
  let n = 0;
  for (const [k, p] of Object.entries(db.posts)) if (p.date < keep) { delete db.posts[k]; n++; }
  db.ideas = db.ideas.filter((i) => i.date >= keep);
  for (const d of Object.keys(db.trends)) if (d < keep) delete db.trends[d];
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
