// Hotness = growth speed, not total size.
//   velocity  = engagement per hour since posting
//   outlier   = engagement vs author's followers (small account blowing up => the format works)
//   accel     = recent growth rate (between our last two snapshots) vs. lifetime average rate
//               > 1.5 means it is speeding up right now  => "🔥正在爆"
// score = percentile within (column, platform), 0-100

export const engagement = (p) =>
  p.views || (p.likes || 0) * 25 + (p.comments || 0) * 60 + (p.shares || 0) * 80;

export function rescore(posts) {
  const now = Date.now();
  for (const p of posts) {
    const t = p.createdAt ? new Date(p.createdAt).getTime() : new Date(p.firstSeenAt).getTime();
    const hours = Math.max(0.5, (now - t) / 3.6e6);
    const eng = engagement(p);
    p.ageHours = Math.round(hours * 10) / 10;
    p.velocity = Math.round(eng / hours);
    p.outlier = p.followers ? +(eng / (p.followers + 500)).toFixed(2) : null;

    p.accel = null;
    const s = p.snaps || [];
    if (s.length >= 2) {
      const [a, b] = s.slice(-2);
      const dh = (new Date(b.t) - new Date(a.t)) / 3.6e6;
      if (dh >= 1 && b.eng > a.eng) {
        const recentRate = (b.eng - a.eng) / dh;
        const avgRate = eng / hours;
        p.accel = avgRate > 0 ? +(recentRate / avgRate).toFixed(2) : null;
      }
    }
    p.hot = p.accel != null && p.accel >= 1.5 && p.velocity > 500;
    p._raw = Math.log10(p.velocity + 1) + (p.outlier != null ? 0.6 * Math.log10(p.outlier + 1) : 0) + (p.hot ? 0.5 : 0);
  }
  const groups = {};
  for (const p of posts) (groups[p.column + ':' + p.platform] ||= []).push(p);
  for (const g of Object.values(groups)) {
    g.sort((a, b) => a._raw - b._raw);
    g.forEach((p, i) => {
      p.score = g.length === 1 ? 50 : Math.round((i / (g.length - 1)) * 100);
      delete p._raw;
    });
  }
}
