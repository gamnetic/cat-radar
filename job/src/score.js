// Ranking = how fast a post is climbing, not how big it already is.
//   likesPerHour = likes / hours since posting                    ("每小时 +N 赞")
//   outlier      = likes vs the author's followers                (small account blowing up => content is strong)
//   accel        = likes/hour over the last refresh window vs. lifetime average  (>1.3 => 🔥 speeding up)
// score = percentile within the platform (0-100), so X and IG are comparable.

export const engagement = (p) => (p.likes || 0) + (p.comments || 0) * 2 + (p.shares || 0) * 3;

export function rescore(posts) {
  const now = Date.now();
  for (const p of posts) {
    const t = p.createdAt ? new Date(p.createdAt).getTime() : new Date(p.firstSeenAt).getTime();
    const hours = Math.max(0.5, (now - t) / 3.6e6);
    const eng = engagement(p);
    p.ageHours = Math.round(hours * 10) / 10;
    p.likesPerHour = Math.round((p.likes || 0) / hours);
    p.velocity = Math.round(eng / hours);
    p.outlier = p.followers ? +((p.likes || 0) / (p.followers + 200)).toFixed(2) : null;

    p.accel = null;
    p.recentPerHour = null;
    const s = p.snaps || [];
    if (s.length >= 2) {
      const [a, b] = s.slice(-2);
      const dh = (new Date(b.t) - new Date(a.t)) / 3.6e6;
      if (dh >= 1) {
        p.recentPerHour = Math.max(0, Math.round((b.eng - a.eng) / dh));
        p.accel = p.velocity > 0 ? +(p.recentPerHour / p.velocity).toFixed(2) : null;
      }
    }
    p.hot = p.accel != null && p.accel >= 1.3 && p.recentPerHour >= 20;
    p._raw = Math.log10(p.velocity + 1)
      + (p.outlier != null ? 0.5 * Math.log10(p.outlier + 1) : 0)
      + (p.accel != null ? 0.4 * Math.log10(p.accel + 0.5) : 0)
      + (p.hot ? 0.3 : 0);
  }
  const groups = {};
  for (const p of posts) (groups[p.platform] ||= []).push(p);
  for (const g of Object.values(groups)) {
    g.sort((a, b) => a._raw - b._raw);
    g.forEach((p, i) => {
      p.score = g.length === 1 ? 50 : Math.round((i / (g.length - 1)) * 100);
      delete p._raw;
    });
  }
}
