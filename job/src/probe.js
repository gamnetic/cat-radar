// one-off: test which X query syntaxes return results (TASK=probe)
import { config } from './config.js';
import { runActor } from './collect/apify.js';
const d = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
const qs = [
  `cat filter:videos min_faves:1000 since:${d}`,
  `ai cat filter:videos since:${d}`,
  `(cat OR kitten) (ai OR sora OR veo) filter:videos since:${d}`,
  `(cat OR kitten) (ai OR sora OR veo) filter:videos min_faves:30 -filter:replies since:${d}`,
];
for (const q of qs) {
  try {
    const r = await runActor(config.apify.actors.x, { searchTerms: [q], sort: 'Top', maxItems: 50 }, 50, 0.5);
    const real = r.filter((x) => !x.noResults);
    console.log(`[${real.length}] ${q}` + (real[0] ? `  e.g. ${(real[0].text || '').slice(0, 80).replace(/\n/g, ' ')} | likes ${real[0].likeCount} | ${real[0].createdAt}` : ''));
  } catch (e) { console.log(`[ERR] ${q} ${e.message.slice(0, 150)}`); }
}
