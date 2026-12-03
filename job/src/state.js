// db.json  — owned by this job (posts, ideas, trends, taste, share results, runs...)
// user.json — owned by the website (idea statuses, shares, requests); the job only reads it
import * as r2 from './r2.js';
import { config } from './config.js';

const emptyDb = () => ({
  posts: {}, ideas: [], trends: {}, taste: [], shareResults: {}, watchTerms: [], runs: [],
  geminiCalls: {}, cost: { perItemUsd: null, lastUsageUsd: null, itemsSinceLast: 0 }, lastUsage: null,
  doneSlots: [], lastFree: '', lastCleanup: '', lastManualAt: '', downloadsDone: {}, creators: {},
});
const emptyUser = () => ({ statuses: {}, shares: [], removedTerms: [], downloads: [], runRequestedAt: '' });

export const S = { db: emptyDb(), user: emptyUser() };

export async function load() {
  const d = await r2.getText('db.json');
  const u = await r2.getText('user.json');
  S.db = { ...emptyDb(), ...(d ? JSON.parse(d) : {}) };
  S.user = { ...emptyUser(), ...(u ? JSON.parse(u) : {}) };
}

export async function save() {
  S.db.runs = S.db.runs.slice(-30);
  S.db.doneSlots = S.db.doneSlots.slice(-20);
  await r2.put('db.json', JSON.stringify(S.db), 'application/json');
}

// ---------- time (Europe/Belgrade) ----------
export function local() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: config.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute };
}
export const today = () => local().date;
export function daysAgo(n) {
  const d = new Date(today() + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
export const pad = (n) => String(n).padStart(2, '0');
export const hhmm = () => { const l = local(); return `${pad(l.hour)}:${pad(l.minute)}`; };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
