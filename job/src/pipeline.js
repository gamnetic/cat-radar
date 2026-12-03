import { config } from './config.js';
import { S, today, daysAgo } from './state.js';
import * as r2 from './r2.js';
import * as src from './collect/sources.js';
import { runActor, usage } from './collect/apify.js';
import { rescore, engagement } from './score.js';
import { analyzeSlot, analyzeShare } from './analyze.js';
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
  log(`Apify 已用 $${used.toFixed(3)} / 上限 $${config.apify.monthlyCapUsd}，本周期约剩 ${runsLeft} 轮，本轮预算 $${perRun.toFixed(3)}（约 ${Math.floor(perRun / perItem)} 条）`);
  return { perRun, perItem };
}

// ---------- collect ----------
export async function collect(log) {
  const db = S.db;
  seedCreators();
  const fetched = [];
  if (config.mock) {
    log('MOCK：使用假数据');
    fetched.push(...mock.posts().map((p) => ({ id: p.source, p })));
  } else if (!config.apify.token) {
    log('未设置 APIFY_TOKEN，无法抓取');
  } else {
    const { perRun, perItem } = await planBudget(log);
    const ctx = { extraKeywords: db.watchTerms.slice(-3).map((w) => w.term), pickCreators };
    // creator sources with an empty list give their budget to keyword search
    const hasCreators = (pl) => Object.values(db.creators).some((c) => c.platform === pl);
    const weight = (s) => {
      const creatorsOf = { tt_search: ['tiktok', 'tt_creators'], x_search: ['x', 'x_creators'] }[s.id];
      if (creatorsOf && !hasCreators(creatorsOf[0])) return s.weight + (sources.find((x) => x.id === creatorsOf[1])?.weight || 0);
      if (s.id.endsWith('creators') && !hasCreators(s.platform)) return 0;
      return s.weight;
    };
    const jobs = [];
    const sources = src.apifySources();
    for (const s of sources) {
      if (!weight(s)) continue;
      const budget = perRun * weight(s);
      // each actor start has a fixed cost, so tiny runs are wasteful: at least 10 items, but only while there's budget left
      const count = Math.min(200, Math.max(perRun > 0 ? 10 : 0, Math.floor(budget / perItem)));
      if (count < 3) continue;
      const input = config.apify.inputOverride(s.id) || s.build(count, ctx);
      if (!input) continue;
      jobs.push({ id: s.id, fn: async () => (await runActor(s.actor, input, count, Math.max(0.5, budget * 1.3))).map(s.map) });
    }
    const res = await Promise.allSettled(jobs.map((j) => j.fn()));
    res.forEach((r, i) => {
      const j = jobs[i];
      if (r.status === 'fulfilled') {
        db.cost.itemsSinceLast += r.value.length;
        fetched.push(...r.value.map((p) => ({ id: j.id, p })));
        log(`${j.id}: ${r.value.length} 条`);
      } else log(`${j.id} 失败: ${String(r.reason?.message || r.reason).slice(0, 200)}`);
    });
  }
  let kept = 0;
  for (const { id, p } of fetched) if (upsert(p, id)) kept++;
  log(`24 小时内的内容 ${kept} 条（丢弃旧内容 ${fetched.length - kept} 条），AI 猫创作者名单 ${Object.keys(db.creators).length} 个`);
  rescore(livePosts());
}

// ---------- analyze: classify AI cats + pick the hottest N ----------
const TAKE = { tiktok: 35, x: 20, instagram: 8 };

export async function analyze(log, slot) {
  const db = S.db;
  const live = livePosts();
  rescore(live);
  const used = new Set(db.ideas.flatMap((i) => i.refs || []));
  const posts = Object.entries(TAKE).flatMap(([plat, n]) =>
    live.filter((p) => p.platform === plat && !used.has(p.key) && p.aiCat !== false)
      .sort((a, b) => b.score - a.score).slice(0, n));
  const refMap = {};
  posts.forEach((p, i) => { p.ref = 'r' + i; refMap[p.ref] = p; });
  log(`候选 ${posts.length} 条（已排除用过的和判定为非 AI 的）`);
  if (!posts.length) return log('没有新的候选内容，本时段跳过');

  const avoid = [...new Set([...db.ideas.map((i) => i.title), ...db.taste.slice(-40).map((t) => t.title)])].slice(-80);
  const tasteOf = (s) => db.taste.filter((t) => t.status === s).slice(-15).map((t) => t.title);
  const saved = Object.values(db.shareResults).filter((r) => r.analysis?.title).slice(-10).map((r) => r.analysis.title);
  const n = config.ideasPerSlot;
  const out = config.mock
    ? mock.analysis(posts, n)
    : await analyzeSlot({ posts, avoid, done: tasteOf('done'), skipped: tasteOf('skip'), saved, n });

  // remember verdicts so non-AI posts aren't re-sent, and grow the creator list
  const aiSet = new Set(out.aiRefs);
  for (const p of posts) {
    p.aiCat = aiSet.has(p.ref);
    if (p.aiCat && p.score >= 40) learnCreator(p);
  }
  pruneCreators();

  const now = new Date().toISOString();
  let made = 0;
  for (const pick of out.picks) {
    const main = refMap[pick.ref];
    if (!main) continue;
    main.aiCat = true;
    const refs = [main.key, ...(pick.similar || []).map((r) => refMap[r]?.key).filter(Boolean)].slice(0, 3);
    db.ideas.push({ ...pick, refs, column: 'cat', id: `${today()}-${slot.replace(':', '')}-${made}-${Math.random().toString(36).slice(2, 6)}`,
      date: today(), slot, createdAt: now });
    made++;
  }
  log(`判定 AI 猫 ${aiSet.size} 条，出选题 ${made} 个；创作者名单 ${Object.keys(db.creators).length} 个`);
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
  for (const i of db.ideas) if (i.date >= keep) for (const k of i.refs || []) targets.push({ t: db.posts[k] });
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
  const live = new Set(db.ideas.filter((i) => i.date >= keep).map((i) => i.id));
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
  for (const [k, p] of Object.entries(db.posts)) if (p.date < keep) { delete db.posts[k]; n++; }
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
