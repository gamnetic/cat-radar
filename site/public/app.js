const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => (v == null ? '-' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'k' : String(v));
const PLAT = { tiktok: 'TikTok', instagram: 'IG', x: 'X', reddit: 'Reddit', web: '链接' };
const XSTATUS = { none: 'X 上还没有 · 蓝海', emerging: 'X 上刚起 · 快拍', saturated: 'X 上已泛滥' };
const TYPE = { video: '视频', gif: 'GIF', image: '图片' };

const state = { tab: 'ideas', day: 0, col: localStorage.getItem('col') || 'cat', platform: '', user: null };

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
  if (r.status === 401) { location.href = '/login.html'; throw new Error('401'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
const view = (name) => api('/api/view/' + name);
async function loadUser() { state.user = await api('/api/user'); return state.user; }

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

// ---------- media ----------
function mediaBox(p) {
  const m = p.media;
  const tag = `<span class="tag">${PLAT[p.platform] || p.platform || ''}${p.mediaType ? ' · ' + (TYPE[p.mediaType] || '') : ''}</span>`;
  const attrs = `data-src="${esc(m?.status === 'ok' ? m.src : '')}" data-type="${esc(m?.type || '')}" data-url="${esc(p.url || '')}"`;
  if (m?.status === 'ok') {
    if (m.type === 'image' || /\.gif$/i.test(m.src)) return `<div class="m" ${attrs}>${tag}<img src="${esc(m.src)}" loading="lazy" alt=""></div>`;
    if (m.type === 'gif') return `<div class="m" ${attrs}>${tag}<video src="${esc(m.src)}" autoplay loop muted playsinline></video></div>`;
    return `<div class="m" ${attrs}>${tag}<video src="${esc(m.src)}#t=0.1" preload="metadata" muted playsinline ${p.thumb ? `poster="${esc(p.thumb)}"` : ''}></video><div class="play">▶</div></div>`;
  }
  const note = m?.status === 'error' ? '未下载到 · 点开原帖' : (p.mediaType || p.url ? '' : '');
  return `<div class="m" ${attrs} style="background-image:url('${esc(p.thumb || '')}')">${tag}${note ? `<div class="play small">${note}</div>` : ''}</div>`;
}

document.addEventListener('click', (e) => {
  const box = e.target.closest('.m');
  if (!box) return;
  const { src, type, url } = box.dataset;
  if (!src) { if (url) window.open(url, '_blank', 'noopener'); return; }
  const v = $('#viewer');
  $('.vbox', v).innerHTML = type === 'image' || /\.gif$/i.test(src)
    ? `<img src="${src}">`
    : `<video src="${src}" controls autoplay playsinline ${type === 'gif' ? 'loop' : ''}></video>`;
  v.hidden = false;
});
$('#viewer').onclick = (e) => {
  if (e.target.tagName === 'VIDEO') return;
  $('#viewer').hidden = true;
  $('#viewer .vbox').innerHTML = '';
};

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
function setCol(col) {
  state.col = col;
  localStorage.setItem('col', col);
  $$('#colSwitch button').forEach((b) => b.classList.toggle('on', b.dataset.col === col));
}
$$('#colSwitch button').forEach((b) => (b.onclick = () => { setCol(b.dataset.col); refresh(); }));

function refresh() {
  const fn = { ideas: loadIdeas, posts: loadPosts, shares: loadShares, status: loadStatus }[state.tab];
  return fn().catch((e) => e.message !== '401' && toast('加载失败：' + e.message));
}

// ---------- ideas ----------
let ideasCache = [];
async function loadIdeas() {
  const [d, user] = await Promise.all([view(`ideas-${dayDate(state.day)}.json`), loadUser()]);
  ideasCache = (d.ideas || []).map((i) => ({ ...i, status: user.statuses[i.id]?.status || null }));
  renderIdeas();
}
function renderIdeas() {
  const open = { cat: 0, meme: 0 };
  for (const i of ideasCache) if (!i.status) open[i.column]++;
  $('#cntCat').textContent = open.cat || '';
  $('#cntMeme').textContent = open.meme || '';
  const ideas = ideasCache.filter((i) => i.column === state.col);
  const list = $('#ideaList');
  if (!ideas.length) {
    list.innerHTML = `<div class="empty">${state.day === 0 ? '今天还没有选题。<br>每天 05:00 / 11:00 / 17:00 / 21:00 左右自动出，每次 3 个。' : '这天没有选题'}</div>`;
    return;
  }
  const groups = {};
  for (const i of ideas) (groups[i.slot] ||= []).push(i);
  const fresh = (i) => Date.now() - new Date(i.createdAt).getTime() < 3 * 3.6e6 && !i.status;
  list.innerHTML = Object.keys(groups).sort().reverse().map((slot) => `
    <div class="slot"><b>${esc(slot)}</b><span>${groups[slot].length} 个</span>${state.day === 0 && groups[slot].some(fresh) ? '<span class="new">新</span>' : ''}</div>
    ${groups[slot].map(ideaCard).join('')}`).join('');
}
function ideaCard(i) {
  const d = Math.min(3, Math.max(1, i.difficulty || 1));
  const tags = (i.hashtags || []).map((h) => '#' + String(h).replace(/^#/, '')).join(' ');
  const caption = [i.caption_en, tags].filter(Boolean).join('\n');
  return `
  <article class="card ${i.status || ''}" data-id="${esc(i.id)}">
    <h2>${esc(i.title_zh || i.title)}</h2>
    <div class="sub">${esc(i.title)}</div>
    <div class="badges">
      <span class="badge ${esc(i.x_status)}">${esc(XSTATUS[i.x_status] || 'X 状态未知')}</span>
      <span class="badge">难度 ${'★'.repeat(d)}${'☆'.repeat(3 - d)}</span>
    </div>
    ${(i.refItems || []).length ? `<div class="refs">${i.refItems.map(refItem).join('')}</div>` : ''}
    <div class="row"><b>为什么火</b>${esc(i.why_hot)}</div>
    <div class="row"><b>猫版拍法</b>${esc(i.cat_version)}</div>
    ${i.sound ? `<div class="row"><b>配乐</b>🎵 ${esc(i.sound)}</div>` : ''}
    ${caption ? `<div class="caption"><span>${esc(caption)}</span><button data-copy="${esc(caption)}">复制</button></div>` : ''}
    <div class="actions">
      <button class="done-btn ${i.status === 'done' ? 'active' : ''}" data-set="done">✓ 拍了</button>
      <button class="skip-btn ${i.status === 'skip' ? 'active' : ''}" data-set="skip">跳过</button>
    </div>
  </article>`;
}
function refItem(p) {
  return `<div class="ref">${mediaBox(p)}
    <div class="meta"><span>${p.views != null ? '▶ ' + fmt(p.views) : '♥ ' + fmt(p.likes)} · ${p.ageHours ?? '?'}h${p.hot ? ' 🔥' : ''}</span><a href="${esc(p.url)}" target="_blank" rel="noopener">原帖↗</a></div>
  </div>`;
}
$('#ideaList').addEventListener('click', async (e) => {
  const copy = e.target.closest('[data-copy]');
  if (copy) { await copyText(copy.dataset.copy); return toast('已复制'); }
  const btn = e.target.closest('[data-set]');
  if (!btn) return;
  const idea = ideasCache.find((i) => i.id === btn.closest('.card').dataset.id);
  const want = btn.classList.contains('active') ? null : btn.dataset.set;
  idea.status = want;
  renderIdeas();
  toast(want === 'done' ? '记下了 🐱' : want === 'skip' ? '已跳过' : '已撤销');
  try { await api('/api/idea-status', { id: idea.id, status: want, title: idea.title, column: idea.column }); }
  catch (err) { toast('保存失败：' + err.message); loadIdeas(); }
});

// ---------- posts ----------
async function loadPosts() {
  const date = dayDate(state.day);
  const [d, ideas] = await Promise.all([view(`posts-${date}.json`), view(`ideas-${date}.json`)]);
  let posts = d[state.col] || [];
  if (state.platform) posts = posts.filter((p) => p.platform === state.platform);
  $('#postGrid').innerHTML = posts.length ? posts.map(postCard).join('') : '<div class="empty">没有数据</div>';
  $('#trendList').innerHTML = (ideas.trends || []).map((t) => `<li>${esc(t.term)} <small>· ${esc(t.source)}${t.traffic ? ' · ' + esc(t.traffic) : ''}</small></li>`).join('') || '<li>无</li>';
}
function postCard(p) {
  const canSave = !p.media || p.media.status === 'error';
  return `<div class="post" data-key="${esc(p.key)}">
    <div style="position:relative">${mediaBox(p)}<span class="score">${p.score ?? '-'}</span>${p.hot ? '<span class="hot">🔥正在爆</span>' : ''}</div>
    <div class="body">
      <div class="txt">${esc(p.text)}</div>
      <div class="meta">${p.views != null ? '▶ ' + fmt(p.views) + ' · ' : ''}♥ ${fmt(p.likes)} · ${p.ageHours ?? '?'}h前${p.followers ? ' · 粉 ' + fmt(p.followers) : ''}</div>
      ${p.music ? `<div class="meta">🎵 ${esc(p.music)}</div>` : ''}
      <div class="links"><a href="${esc(p.url)}" target="_blank" rel="noopener">原帖↗</a>${canSave ? '<button class="mini" data-dl>存到本站</button>' : ''}</div>
    </div></div>`;
}
$('#postGrid').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-dl]');
  if (!b) return;
  await api('/api/download', { key: b.closest('.post').dataset.key });
  b.textContent = '排队中…';
  b.disabled = true;
  toast('已加入下载，1-3 分钟后刷新');
});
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
  const [user, results] = await Promise.all([loadUser(), view('shares.json')]);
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
  return `<article class="card" data-id="${esc(s.id)}">
    <div class="sub">${new Date(s.createdAt).toLocaleString()} · <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc((s.url || '').slice(0, 48))}</a></div>
    ${s.url ? `<div class="refs"><div class="ref">${mediaBox({ url: s.url, platform: r.platform, thumb: r.thumb, media: r.media })}</div></div>` : ''}
    ${s.text ? `<div class="row"><b>备注</b>${esc(s.text)}</div>` : ''}
    ${pending ? '<div class="row">⏳ 分析中…（通常 1-3 分钟）</div>' : ''}
    ${!pending && r.status === 'error' ? `<div class="row" style="color:var(--red)">分析失败：${esc(r.error)} <button class="mini" data-retry>重试</button></div>` : ''}
    ${!pending && r.status === 'done' ? `
      <h2>${esc(a.title_zh || a.title)}</h2><div class="sub">${esc(a.title)}</div>
      <div class="row"><b>为什么火</b>${esc(a.why_hot)}</div>
      <div class="row"><b>猫版拍法</b>${esc(a.cat_version)}</div>
      ${a.sound ? `<div class="row"><b>配乐</b>🎵 ${esc(a.sound)}</div>` : ''}
      ${caption ? `<div class="caption"><span>${esc(caption)}</span><button data-copy="${esc(caption)}">复制</button></div>` : ''}` : ''}
    <div class="actions"><button data-del>删除</button></div>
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
    $('#statusBox').innerHTML = '<div class="empty">后台还没运行过。<br>去 GitHub → Actions 手动运行一次 tick，或点下面的按钮。</div>';
    $('#runLogs').innerHTML = '';
    return;
  }
  const u = s.apify?.usage;
  $('#statusBox').innerHTML = `
    <div class="kv">
      <div>出选题</div><div>每天 ${s.slots.map((h) => String(h).padStart(2, '0') + ':00').join(' / ')}（可能晚几分钟）<br>每次 猫 ${s.ideasPerSlot} + 热梗 ${s.ideasPerSlot}</div>
      <div>后台更新</div><div>${new Date(s.updatedAt).toLocaleString()}</div>
      <div>Apify</div><div>${s.apify.configured ? (u?.usedUsd != null ? `本周期已用 $${u.usedUsd.toFixed(2)} / 上限 $${s.apify.capUsd}` : '已配置') : '❌ 未配置'}${s.apify.perItemUsd ? `<br><small>实测每条约 $${s.apify.perItemUsd.toFixed(4)}</small>` : ''}</div>
      <div>Gemini</div><div>${s.gemini.configured ? `${esc(s.gemini.model)} · 今天 ${s.gemini.callsToday}/${s.gemini.cap} 次` : '❌ 未配置'}</div>
      ${s.mock ? '<div>模式</div><div>MOCK 演示数据</div>' : ''}
      <div>额外关注</div><div>${(s.watchTerms || []).length ? s.watchTerms.map((w) => `<span class="chip">#${esc(w.term)}<button data-term="${esc(w.term)}">×</button></span>`).join('') : '<span class="hint">从“收藏”里自动学习</span>'}</div>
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
setCol(state.col);
const q = new URLSearchParams(location.search);
setTab(q.get('tab') || 'ideas');
if (q.get('saved')) toast('已收藏 ✓ 1-3 分钟后出分析');
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.tab === 'ideas') loadIdeas(); });
