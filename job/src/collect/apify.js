import { config } from '../config.js';

const API = 'https://api.apify.com/v2';

// Runs an actor and returns dataset items. `budgetUsd` is a hard cost cap for the run.
export async function runActor(actor, input, maxItems, budgetUsd) {
  const id = actor.replace('/', '~');
  const qs = new URLSearchParams({
    token: config.apify.token,
    timeout: '280',
    maxItems: String(maxItems),
    maxTotalChargeUsd: budgetUsd.toFixed(3),
  });
  const res = await fetch(`${API}/acts/${id}/run-sync-get-dataset-items?${qs}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(300_000),
  });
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
