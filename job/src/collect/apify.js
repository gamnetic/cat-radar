import { config } from '../config.js';

const API = 'https://api.apify.com/v2';

// Runs an actor and returns dataset items. `budgetUsd` is a hard cost cap for the run.
async function callRun(id, input, maxItems, budgetUsd) {
  const qs = new URLSearchParams({
    token: config.apify.token,
    timeout: '280',
    maxItems: String(maxItems), // the real cost cap for pay-per-result actors
    maxTotalChargeUsd: budgetUsd.toFixed(3),
  });
  return fetch(`${API}/acts/${id}/run-sync-get-dataset-items?${qs}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(300_000),
  });
}

// Runs an actor and returns dataset items.
export async function runActor(actor, input, maxItems, budgetUsd) {
  const id = actor.replace('/', '~');
  let res = await callRun(id, input, maxItems, budgetUsd);
  if (res.status === 400) {
    const t = await res.text();
    // some actors demand a minimum maxTotalChargeUsd (e.g. $0.50 / $1.00) -> retry with it; maxItems still caps cost
    const min = t.includes('max-total-charge-usd-below-minimum') && +((t.match(/minimum of \$([\d.]+)/) || [])[1]);
    if (!min) throw new Error(`Apify ${actor} HTTP 400: ${t.slice(0, 300)}`);
    res = await callRun(id, input, maxItems, min);
  }
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Apify ${actor} HTTP ${res.status}: ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? data.slice(0, maxItems) : [];
}

let usageCache = { at: 0, value: null };

// { usedUsd, limitUsd, cycleStart, cycleEnd }
export async function usage(force = false) {
  if (!config.apify.token) return null;
  if (!force && Date.now() - usageCache.at < 10 * 60_000) return usageCache.value;
  try {
    const r = await fetch(`${API}/users/me/limits?token=${config.apify.token}`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return usageCache.value;
    const d = (await r.json())?.data || {};
    const value = {
      usedUsd: d.current?.monthlyUsageUsd ?? null,
      limitUsd: d.limits?.maxMonthlyUsageUsd ?? null,
      cycleStart: d.monthlyUsageCycle?.startAt ?? null,
      cycleEnd: d.monthlyUsageCycle?.endAt ?? null,
    };
    usageCache = { at: Date.now(), value };
    return value;
  } catch {
    return usageCache.value;
  }
}
