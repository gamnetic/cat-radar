const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => (v == null ? '-' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'k' : String(v));
const PLAT = { tiktok: 'TikTok', instagram: 'IG', x: 'X', web: '链接' };
const XSTATUS = { none: 'X 上还没有 · 蓝海', emerging: 'X 上刚起 · 快做', saturated: 'X 上已泛滥' };

const state = { tab: 'ideas', day: 0, slot: '', platform: '' };
const me = { loggedIn: false, canLogin: false };
const canEdit = () => me.loggedIn;

// ---------- dates (Europe/Belgrade) ----------
function dayDate(n) {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());
  const x = new Date(d + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() - n);
  return x.toISOString().slice(0, 10);
}

// ---------- api ----------
async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 401) { location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search); throw new Error('401'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
const view = (name) => api('/api/view/' + name);

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return; } catch {}
  const ta = document.createElement('textarea');
  ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch {}
  ta.remove();
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 2200);
}

// ---------- player ----------
// p.play = { kind: 'embed'|'direct'|'r2'|'none', src, type }
function playerTile(p, big = false) {
  const play = p.play;
  const ok = play && play.kind !== 'none';
  const cover = p.thumb ? `<img src="${esc(p.thumb)}" referrerpolicy="no-referrer" loading="lazy" alt="" onerror="this.remove()">` : '';
  const label = `<span class="tag">${PLAT[p.platform] || p.platform || ''}${play?.kind === 'r2' ? ' · 本站' : ''}</span>`;
  const state_ = !play ? '<div class="play small">准备中…</div>'
    : ok ? '<div class="play">▶</div>' : '<div class="play small">无法内嵌 · 点开原帖</div>';
  return `<div class="m ${big ? 'big' : ''}" data-kind="${esc(play?.kind || '')}" data-src="${esc(play?.src || '')}" data-type="${esc(play?.type || '')}" data-url="${esc(p.url || '')}" data-key="${esc(p.key || '')}">${cover}${label}${state_}</div>`;
}

function openViewer({ kind, src, type, url, key }) {
  if (!src || kind === 'none' || !kind) { if (url) window.open(url, '_blank', 'noopener'); return; }
  const v = $('#viewer');
  let inner;
  if (kind === 'embed') inner = `<iframe src="${esc(src)}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>`;
  else if (type === 'image' || /\.(jpe?g|png|webp|gif|svg)(\?|$)/i.test(src)) inner = `<img src="${esc(src)}" referrerpolicy="no-referrer">`;
  else inner = `<video src="${esc(src)}" controls autoplay playsinline ${type === 'gif' ? 'loop' : ''}></video>`;
  $('.vbox', v).innerHTML = inner + `<div class="vfoot"><a href="${esc(url)}" target="_blank" rel="noopener">原帖 ↗</a>${canEdit() && kind === 'embed' && key ? `<button data-save="${esc(key)}">播放不了？存到本站</button>` : ''}</div>`;
  v.hidden = false;
}
function closeViewer() { $('#viewer').hidden = true; $('#viewer .vbox').innerHTML = ''; }

document.addEventListener('click', async (e) => {
  const tile = e.target.closest('.m');
  if (tile) return openViewer(tile.dataset);
  const save = e.target.closest('[data-save]');
  if (save) {
    await api('/api/download', { key: save.dataset.save });
    save.textContent = '已排队，1-3 分钟后刷新';
    save.disabled = true;
  }
});
$('#viewer').addEventListener('click', (e) => { if (e.target.id === 'viewer' || e.target.classList.contains('vclose')) closeViewer(); });

// ---------- navigation ----------
function setTab(tab) {
  state.tab = tab;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $$('.tab').forEach((s) => s.classList.toggle('on', s.id === tab));
  document.body.className = tab + '-mode';
  history.replaceState(null, '', tab === 'ideas' ? '/' : '/?tab=' + tab);
  refresh();
}
$$('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
$$('#days button').forEach((b) => (b.onclick = () => {
  state.day = +b.dataset.day;
  $$('#days button').forEach((x) => x.classList.toggle('on', x === b));
  refresh();
}));
$$('#slots button').forEach((b) => (b.onclick = () => {
  state.slot = b.dataset.slot;
  $$('#slots button').forEach((x) => x.classList.toggle('on', x === b));
  renderIdeas();
}));

function refresh() {
  const fn = { ideas: loadIdeas, posts: loadPosts, shares: loadShares, status: loadStatus }[state.tab];
  return fn().catch((e) => e.message !== '401' && toast('加载失败：' + e.message));
}

// ---------- ideas ----------
let ideasCache = [];
async function loadIdeas() {
  const [d, user] = await Promise.all([view(`ideas-${dayDate(state.day)}.json`), api('/api/user')]);
  ideasCache = (d.ideas || []).map((i) => ({ ...i, status: user.statuses[i.id]?.status || null }));
  renderIdeas();
}
const slotOf = (i) => (i.slot || '').slice(0, 2);
function renderIdeas() {
  // counts of not-yet-handled ideas per slot
  const open = {};
  for (const i of ideasCache) if (!i.status) { open[slotOf(i)] = (open[slotOf(i)] || 0) + 1; open[''] = (open[''] || 0) + 1; }
  $$('#slots button').forEach((b) => { $('i', b).textContent = open[b.dataset.slot] || ''; });

  const ideas = ideasCache.filter((i) => !state.slot || slotOf(i) === state.slot);
  const list = $('#ideaList');
  if (!ideas.length) {
    list.innerHTML = `<div class="empty">${state.day === 0 ? '这个时段还没有内容。<br>每天 05:00 / 11:00 / 17:00 / 21:00 左右各出 10 条。' : '这天这个时段没有内容'}</div>`;
    return;
  }
  const groups = {};
  for (const i of ideas) (groups[i.slot] ||= []).push(i);
  const fresh = (i) => Date.now() - new Date(i.createdAt).getTime() < 3 * 3.6e6 && !i.status;
  list.innerHTML = Object.keys(groups).sort().reverse().map((slot) => `
    <div class="slot"><b>${esc(slot)}</b><span>${groups[slot].length} 条</span>${state.day === 0 && groups[slot].some(fresh) ? '<span class="new">新</span>' : ''}</div>
    ${groups[slot].map(ideaCard).join('')}`).join('');
}

function ideaCard(i) {
  const d = Math.min(3, Math.max(1, i.difficulty || 1));
  const tags = (i.hashtags || []).map((h) => '#' + String(h).replace(/^#/, '')).join(' ');
  const caption = [i.caption_en, tags].filter(Boolean).join('\n');
  const [main, ...similar] = i.refItems || [];
  const shots = (i.storyboard || []).map((s, k) => {
    const pr = (i.prompts || [])[k];
    return `<li><div>${esc(s)}</div>${pr ? `<div class="prompt"><code>${esc(pr)}</code><button data-copy="${esc(pr)}">复制</button></div>` : ''}</li>`;
  }).join('');
  const allPrompts = (i.prompts || []).map((p, k) => `Shot ${k + 1}: ${p}`).join('\n\n');
  return `
  <article class="card ${i.status || ''}" data-id="${esc(i.id)}">
    <div class="head">
      ${main ? `<div class="mainplay">${playerTile(main, true)}</div>` : ''}
      <div class="info">
        <h2>${esc(i.title_zh || i.title)}</h2>
        <div class="sub">${esc(i.title)}</div>
        ${main ? `<div class="stats">${main.views != null ? '▶ ' + fmt(main.views) + ' · ' : ''}♥ ${fmt(main.likes)} · ${main.ageHours ?? '?'}h 前${main.hot ? ' · 🔥正在爆' : ''}<br>@${esc(main.author || '')} <a href="${esc(main.url)}" target="_blank" rel="noopener">原帖↗</a></div>` : ''}
        <div class="badges">
          <span class="badge ${esc(i.x_status)}">${esc(XSTATUS[i.x_status] || 'X 状态未知')}</span>
          <span class="badge">难度 ${'★'.repeat(d)}${'☆'.repeat(3 - d)}</span>
          ${i.style ? `<span class="badge">${esc(i.style)}</span>` : ''}
        </div>
      </div>
    </div>
    <div class="row"><b>为什么火</b>${esc(i.why_hot)}</div>
    ${shots ? `<details class="shots"><summary>分镜 + 生成提示词（${(i.storyboard || []).length} 个镜头）${allPrompts ? `<button class="mini" data-copy="${esc(allPrompts)}">复制全部</button>` : ''}</summary><ol>${shots}</ol></details>` : ''}
    ${i.sound ? `<div class="row"><b>配乐</b>🎵 ${esc(i.sound)}</div>` : ''}
    ${caption ? `<div class="caption"><span>${esc(caption)}</span><button data-copy="${esc(caption)}">复制</button></div>` : ''}
    ${similar.length ? `<div class="refs"><span class="hint">类似：</span>${similar.map((p) => `<div class="ref">${playerTile(p)}</div>`).join('')}</div>` : ''}
    ${canEdit() ? `<div class="actions">
      <button class="done-btn ${i.status === 'done' ? 'active' : ''}" data-set="done">✓ 做了</button>
      <button class="skip-btn ${i.status === 'skip' ? 'active' : ''}" data-set="skip">跳过</button>
    </div>` : ''}
  </article>`;
}

$('#ideaList').addEventListener('click', async (e) => {
  const copy = e.target.closest('[data-copy]');
  if (copy) { e.preventDefault(); await copyText(copy.dataset.copy); return toast('已复制'); }
  const btn = e.target.closest('[data-set]');
  if (!btn) return;
  const idea = ideasCache.find((i) => i.id === btn.closest('.card').dataset.id);
  const want = btn.classList.contains('active') ? null : btn.dataset.set;
  idea.status = want;
  renderIdeas();
  toast(want === 'done' ? '记下了 🐱' : want === 'skip' ? '已跳过' : '已撤销');
  try { await api('/api/idea-status', { id: idea.id, status: want, title: idea.title, column: 'cat' }); }
  catch (err) { toast('保存失败：' + err.message); loadIdeas(); }
});

// ---------- posts ----------
async function loadPosts() {
  const d = await view(`posts-${dayDate(state.day)}.json`);
  let posts = d.posts || [];
  if (state.platform) posts = posts.filter((p) => p.platform === state.platform);
  $('#postGrid').innerHTML = posts.length ? posts.map(postCard).join('') : '<div class="empty">没有数据</div>';
}
function postCard(p) {
  return `<div class="post">
    <div style="position:relative">${playerTile(p)}<span class="score">${p.score ?? '-'}</span>${p.hot ? '<span class="hot">🔥正在爆</span>' : ''}</div>
    <div class="body">
      <div class="txt">${esc(p.text)}</div>
      <div class="meta">${p.views != null ? '▶ ' + fmt(p.views) + ' · ' : ''}♥ ${fmt(p.likes)} · ${p.ageHours ?? '?'}h前${p.aiCat ? ' · <b class="ai">AI✓</b>' : ''}</div>
      <div class="meta">@${esc(p.author || '')}${p.fromCreator ? ' · 名单内' : ''}</div>
      <div class="links"><a href="${esc(p.url)}" target="_blank" rel="noopener">原帖↗</a>${canEdit() && p.play?.kind !== 'r2' ? `<button class="mini" data-save="${esc(p.key)}">存到本站</button>` : ''}</div>
    </div></div>`;
}
$('#platFilter').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.platform = b.dataset.p;
  $$('#platFilter button').forEach((x) => x.classList.toggle('on', x === b));
  loadPosts();
};

// ---------- shares ----------
let sharePoll = 0;
async function loadShares() {
  const [user, results] = await Promise.all([api('/api/user'), view('shares.json')]);
  const shares = [...user.shares].reverse();
  $('#shareList').innerHTML = shares.length
    ? shares.map((s) => shareCard(s, results[s.id] || {})).join('')
    : '<div class="empty">还没有收藏（收藏 3 天后自动删除）</div>';
  const waiting = shares.some((s) => { const r = results[s.id]; return !r || !r.status || (s.retryAt && s.retryAt > (r.attemptAt || '')); });
  clearTimeout(sharePoll);
  if (waiting) sharePoll = setTimeout(() => state.tab === 'shares' && loadShares(), 15000);
}
function shareCard(s, r) {
  const a = r.analysis || {};
  const caption = [a.caption_en, (a.hashtags || []).map((h) => '#' + String(h).replace(/^#/, '')).join(' ')].filter(Boolean).join('\n');
  const pending = !r.status || (s.retryAt && s.retryAt > (r.attemptAt || ''));
  const shots = (a.storyboard || []).map((x, k) => `<li><div>${esc(x)}</div>${(a.prompts || [])[k] ? `<div class="prompt"><code>${esc(a.prompts[k])}</code><button data-copy="${esc(a.prompts[k])}">复制</button></div>` : ''}</li>`).join('');
  return `<article class="card" data-id="${esc(s.id)}">
    <div class="head">
      ${s.url ? `<div class="mainplay">${playerTile({ url: s.url, platform: r.platform, thumb: r.thumb, play: r.play }, true)}</div>` : ''}
      <div class="info">
        <div class="sub">${new Date(s.createdAt).toLocaleString()}</div>
        ${s.text ? `<div class="row"><b>备注</b>${esc(s.text)}</div>` : ''}
        ${pending ? '<div class="row">⏳ 分析中…（1-3 分钟）</div>' : ''}
        ${!pending && r.status === 'error' ? `<div class="row" style="color:var(--red)">分析失败：${esc(r.error)} <button class="mini" data-retry>重试</button></div>` : ''}
        ${!pending && r.status === 'done' ? `<h2>${esc(a.title_zh || a.title)}</h2><div class="sub">${esc(a.title)}</div>` : ''}
      </div>
    </div>
    ${!pending && r.status === 'done' ? `
      <div class="row"><b>为什么火</b>${esc(a.why_hot)}</div>
      ${shots ? `<details class="shots" open><summary>分镜 + 生成提示词</summary><ol>${shots}</ol></details>` : ''}
      ${caption ? `<div class="caption"><span>${esc(caption)}</span><button data-copy="${esc(caption)}">复制</button></div>` : ''}` : ''}
    ${canEdit() ? '<div class="actions"><button data-del>删除</button></div>' : ''}
  </article>`;
}
$('#shareList').addEventListener('click', async (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const copy = e.target.closest('[data-copy]');
  if (copy) { await copyText(copy.dataset.copy); return toast('已复制'); }
  if (e.target.closest('[data-retry]')) { await api('/api/share-retry', { id: card.dataset.id }); return loadShares(); }
  if (e.target.closest('[data-del]')) { await api('/api/share-delete', { id: card.dataset.id }); loadShares(); }
});
$('#shareForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  await api('/api/share', { url: f.url.value.trim(), text: f.text.value.trim() });
  f.reset();
  toast('已收藏，1-3 分钟后出分析');
  loadShares();
};

// ---------- status ----------
async function loadStatus() {
  const s = await view('status.json');
  if (!s.updatedAt) {
    $('#statusBox').innerHTML = '<div class="empty">后台还没运行过，点下面的按钮跑一次。</div>';
    $('#runLogs').innerHTML = '';
    return;
  }
  const u = s.apify?.usage;
  const creators = s.creators || [];
  $('#statusBox').innerHTML = `
    <div class="kv">
      <div>出内容</div><div>每天 ${s.slots.map((h) => String(h).padStart(2, '0') + ':00').join(' / ')}（可能晚几分钟），每次 ${s.ideasPerSlot} 条</div>
      <div>后台更新</div><div>${new Date(s.updatedAt).toLocaleString()}</div>
      <div>Apify</div><div>${s.apify.configured ? (u?.usedUsd != null ? `本周期已用 $${u.usedUsd.toFixed(2)} / 上限 $${s.apify.capUsd}` : '已配置') : '❌ 未配置'}</div>
      <div>AI 模型</div><div>${s.gemini.configured ? `${esc(s.gemini.model)} · 今天 ${s.gemini.callsToday}/${s.gemini.cap} 次` : '❌ 未配置'}</div>
      ${s.mock ? '<div>模式</div><div>MOCK 演示数据</div>' : ''}
      <div>搜索词</div><div>${(s.keywords || []).map((k) => `<span class="chip">${esc(k)}</span>`).join('')}${(s.watchTerms || []).map((w) => `<span class="chip">${esc(w.term)}<button data-term="${esc(w.term)}">×</button></span>`).join('')}</div>
      <div>创作者名单</div><div>${creators.length ? creators.slice(0, 40).map((c) => `<span class="chip">${PLAT[c.platform] || c.platform} @${esc(c.user)} <small>${c.hits}</small></span>`).join('') + (creators.length > 40 ? ` …共 ${creators.length} 个` : '') : '<span class="hint">自动学习中，跑几轮就有了</span>'}</div>
    </div>`;
  $('#runLogs').innerHTML = (s.runs || []).map((r, i) => `
    <details class="run" ${i === 0 ? 'open' : ''}><summary>${r.finishedAt ? (r.ok ? '✅' : '❌') : '⏳'} ${esc(r.kind)} · ${new Date(r.startedAt).toLocaleString()}</summary><pre>${esc((r.log || []).join('\n') || '（无事可做）')}</pre></details>`).join('');
}
$('#statusBox').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-term]');
  if (!b) return;
  await api('/api/watch-delete', { term: b.dataset.term });
  b.closest('.chip').remove();
  toast('下次运行后生效');
});
$('#runBtn').onclick = async () => {
  if (!confirm('现在跑一轮抓取 + 出选题？')) return;
  try {
    const r = await api('/api/run', {});
    toast(r.woke ? '已触发，3-6 分钟后回到“选题”查看' : '已记录，下一次定时运行（30 分钟内）会执行');
  } catch (e) { toast(e.message); }
};

// ---------- boot ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
const q = new URLSearchParams(location.search);
$('#loginBtn')?.addEventListener('click', () => { location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search); });
(async () => {
  try { Object.assign(me, await api('/api/me')); } catch {}
  document.documentElement.classList.toggle('readonly', !me.loggedIn);
  const lb = $('#loginBtn');
  if (lb) lb.hidden = me.loggedIn || !me.canLogin;
  setTab(q.get('tab') || 'ideas');
})();
if (q.get('saved')) toast('已收藏 ✓ 1-3 分钟后出分析');
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.tab === 'ideas') loadIdeas(); });
