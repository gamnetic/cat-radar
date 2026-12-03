// Entry point, run by GitHub Actions every 30 min ("tick") or on demand from the website.
//   TASK=auto    scheduled tick: publish slot (05/11/17/21 Belgrade) if due, otherwise just shares/media
//   TASK=round   collect + publish ideas right now
//   TASK=pending only process shares / download requests
import { config } from './config.js';
import { S, load, save, local, pad, hhmm } from './state.js';
import * as P from './pipeline.js';
import { writeViews } from './views.js';

const task = (process.env.TASK || 'auto').trim() || 'auto';
if (task === 'probe') { await import('./probe.js'); process.exit(0); }
const started = Date.now();
const deadline = started + 22 * 60_000; // leave room inside the 30-min job timeout

await load();
const db = S.db;
const run = { id: Date.now().toString(36), kind: task, startedAt: new Date().toISOString(), log: [] };
db.runs.push(run);
const log = (m) => { run.log.push(`${hhmm()} ${m}`); console.log(m); };

try {
  const L = local();
  if ((db.version || 0) < 4) { // switched to AI cats: drop old real-cat / meme data, keep budget calibration
    db.posts = {}; db.ideas = []; db.trends = {}; db.doneSlots = []; db.creators = db.creators || {};
    db.version = 4;
    log('数据已升级为 AI 猫热榜版本');
  }
  P.syncTaste();

  if (db.lastCleanup !== L.date) {
    await P.cleanup(log);
    db.lastCleanup = L.date;
  }

  const manualWanted = task === 'round' || (S.user.runRequestedAt && S.user.runRequestedAt > (db.lastManualAt || ''));
  if (manualWanted) {
    run.kind = '手动一轮';
    await P.collect(log);
    await P.buildList(log);
    db.lastManualAt = new Date().toISOString();
  } else if (task !== 'pending') {
    const slot = [...config.slots].reverse().find((h) => h <= L.hour);
    const key = slot != null ? `${L.date} ${slot}` : null;
    if (key && L.hour - slot <= 1 && !db.doneSlots.includes(key)) {
      run.kind = `刷新热榜 ${pad(slot)}:00`;
      db.doneSlots.push(key); // mark first so a crash doesn't make us burn budget twice
      await P.collect(log, { slotHour: slot });
      await P.buildList(log);
    } else {
      run.kind = '检查';
    }
  } else {
    run.kind = '处理收藏';
  }

  await P.processShares(log);
  await P.media(log, deadline);
  run.ok = true;
} catch (e) {
  run.ok = false;
  log('出错: ' + (e.stack || e.message));
} finally {
  run.finishedAt = new Date().toISOString();
  try { await writeViews(); } catch (e) { console.error('views failed', e); }
  await save();
  console.log(`done in ${Math.round((Date.now() - started) / 1000)}s`);
}
process.exit(run.ok ? 0 : 1);
