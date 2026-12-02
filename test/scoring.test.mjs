// Parity test: lib/scoring.js vs the original Python scorer, on Sleeper projections x 25 anonymous league scoring settings.
import { readFileSync } from 'node:fs';
import { score } from '../lib/scoring.js';
const ref = JSON.parse(readFileSync(new URL('./scoring_cases.json', import.meta.url), 'utf8'));
let worst = 0, fails = 0, n = 0;
for (const c of ref.cases) ref.settings.forEach((s, j) => {
  const v = score(c.stats, s, c.pos); n++;
  const e = Math.abs(v - c.pts[j]); worst = Math.max(worst, e);
  if (e > 1e-9 && fails++ < 5) console.log('mismatch', c.pos, j, v, c.pts[j]);
});
console.log(`scoring: ${n} (player, league) pairs, worst abs err ${worst.toExponential(2)}`);
if (fails) { console.log(`FAIL: ${fails}`); process.exit(1); }
console.log('PASS: JS scorer matches the Python scorer');
