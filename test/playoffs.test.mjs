// Playoff engine self-consistency: exact clinch/elimination calls must agree with the simulation (an IN combination
// must give 100% in every simulated season, OUT 0%), probabilities must add up, and lineups must respect slots.
// Usage: node test/playoffs.test.mjs
import { prepare, simulate, scenarios, conditional, bestLineup, seedOrder, reached, DIV, DEFAULT_HP, TIEBREAKS } from '../lib/playoffs.js';

let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log('FAIL', msg); } };

function rng(seed) { let s = seed >>> 0; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 >>> 0) / 4294967296); }
const NFL = ['KC', 'BUF', 'DAL', 'PHI', 'SF', 'SEA', 'MIA', 'NYJ', 'DET', 'GB', 'CIN', 'BAL', 'LAR', 'ARI', 'MIN', 'CHI'];

function league({ n = 8, R = 14, w = 13, nPlayoff = 4, divs = 0, median = false, seed = 1, tiebreak = ['PF'], final = false }) {
  const r = rng(seed);
  const teams = Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `T${i + 1}`, div: divs ? (i % divs) : null }));
  // round-robin-ish schedule
  const games = [];
  for (let wk = 1; wk <= R; wk++) {
    const ids = teams.map(t => t.id);
    const rot = ids.slice(1); for (let k = 0; k < (wk - 1) % (n - 1); k++) rot.unshift(rot.pop());
    const order = [ids[0], ...rot];
    for (let k = 0; k < n / 2; k++) games.push({ week: wk, a: order[k], b: order[n - 1 - k] });
  }
  const weekScores = {};
  for (let wk = 1; wk < w; wk++) { weekScores[wk] = {}; teams.forEach(t => { weekScores[wk][t.id] = Math.round(80 + 60 * r()); }); }
  const pos = ['QB', 'RB', 'RB', 'RB', 'WR', 'WR', 'WR', 'WR', 'TE', 'TE', 'K', 'DEF', 'RB', 'WR'];
  const rosters = {};
  teams.forEach(t => { rosters[t.id] = pos.map((p, j) => ({ pid: `${t.id}-${j}`, pos: p, m: 3 + 18 * r(), nfl: NFL[Math.floor(r() * NFL.length)] })); });
  const nfl = {};
  for (let u = w + 1; u <= R; u++) { nfl[u] = {}; for (let k = 0; k < NFL.length; k += 2) { nfl[u][NFL[k]] = NFL[k + 1]; nfl[u][NFL[k + 1]] = NFL[k]; } }
  const starters = [];
  teams.forEach(t => bestLineup(rosters[t.id], SLOTS).forEach(p => starters.push({ tid: t.id, pos: p.pos, m: p.m, nfl: p.nfl, opp: null })));
  // final: this week's games are over (scores with decimals, so no exact PF ties)
  const current = final
    ? { week: w, games: games.filter(g => g.week === w).map(g => ({ a: g.a, b: g.b, ma: 80 + 60 * r(), mb: 80 + 60 * r(), va: 0, vb: 0, c: 0, final: true })) }
    : { week: w, starters };
  return { key: `syn:${seed}`, week: w, firstWeek: 1, lastRegWeek: R, rec: 1, teams,
    rules: { nPlayoff, nBye: 2 ** Math.ceil(Math.log2(nPlayoff)) - nPlayoff, median, divWinnersFirst: divs >= 2, tiebreak },
    weekScores, games, current, rosters, slots: SLOTS, nfl };
}
const SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF'];

// lineup respects slots
{
  const ps = [{ pos: 'QB', m: 20 }, { pos: 'QB', m: 18 }, { pos: 'RB', m: 15 }, { pos: 'RB', m: 9 }, { pos: 'RB', m: 8 }, { pos: 'WR', m: 14 },
    { pos: 'WR', m: 12 }, { pos: 'WR', m: 11 }, { pos: 'TE', m: 7 }, { pos: 'K', m: 8 }, { pos: 'DEF', m: 6 }];
  const L = bestLineup(ps, SLOTS);
  check(L.length === 9, 'lineup size');
  check(L.filter(p => p.pos === 'QB').length === 1, 'one QB without superflex');
  check(L.some(p => p.m === 11), 'flex takes the best remaining RB/WR/TE');
  const L2 = bestLineup(ps, [...SLOTS, 'SUPER_FLEX']);
  check(L2.filter(p => p.pos === 'QB').length === 2, 'superflex takes the 2nd QB');
}

const cases = [
  { n: 8, R: 14, w: 13, nPlayoff: 4, seed: 1 },
  { n: 8, R: 14, w: 14, nPlayoff: 4, seed: 2 },
  { n: 10, R: 14, w: 13, nPlayoff: 6, seed: 3 },
  { n: 12, R: 14, w: 13, nPlayoff: 6, divs: 3, seed: 4 },
  { n: 12, R: 14, w: 14, nPlayoff: 6, divs: 2, seed: 5 },
  { n: 10, R: 14, w: 13, nPlayoff: 4, median: true, seed: 6 },
  { n: 12, R: 14, w: 14, nPlayoff: 6, divs: 2, median: true, seed: 7 },
  { n: 8, R: 14, w: 12, nPlayoff: 4, seed: 8 },
  { n: 10, R: 14, w: 12, nPlayoff: 4, divs: 2, seed: 10 },
  { n: 12, R: 14, w: 13, nPlayoff: 6, divs: 4, median: true, seed: 11 },
  { n: 8, R: 14, w: 13, nPlayoff: 2, divs: 4, seed: 12 },
];
const CHAINS = [TIEBREAKS.sleeper, TIEBREAKS.H2H_RECORD, TIEBREAKS.INTRA_DIVISION_RECORD];
let nIn = 0, nOut = 0, nOpen = 0;
for (const c of cases.flatMap(c => CHAINS.map(tiebreak => ({ ...c, tiebreak })))) {
  const inp = league(c);
  const S = prepare(inp, { a: 0, b: 1, tau2: 30, c: 1.2, d: 2 });
  const sim = simulate(S, { n: 4000, seed: 7 });
  const sumP = sim.teams.reduce((a, t) => a + t.pPlayoff, 0);
  check(Math.abs(sumP - c.nPlayoff) < 1e-9, `sum pPlayoff = nPlayoff (${sumP}) case ${c.seed}`);
  for (const t of sim.teams) check(Math.abs(t.rank.reduce((a, b) => a + b, 0) - 1) < 1e-9, 'rank dist sums to 1');
  // one division winner per division per season, always a playoff team when there are no more divisions than spots
  if (S.useDiv) for (let d = 0; d < S.nDiv; d++) {
    const sumD = sim.teams.reduce((a, t, i) => a + (S.div[i] === d ? t.pDiv : 0), 0);
    check(Math.abs(sumD - 1) < 1e-9, `sum pDiv in division ${d} = 1 (${sumD}) case ${c.seed}`);
  }
  if (S.useDiv && S.nDiv <= c.nPlayoff) for (let s = 0; s < sim.N; s++) for (let i = 0; i < S.n; i++)
    if (sim.dwon[s * S.n + i]) check(sim.ranks[s * S.n + i] <= S.nDiv, `division winner seeded ${sim.ranks[s * S.n + i]} (case ${c.seed})`);
  for (let i = 0; i < S.n; i++) {
    for (const k of [c.nPlayoff, 1, S.n - 1, ...(S.useDiv ? [DIV] : [])]) {   // playoffs, #1 seed, not last, division
      const sc = scenarios(S, i, k);
      if (!sc) continue;
      const openIdx = S.curG.map((g, gi) => gi).filter(gi => !S.curG[gi].final);
      const nOpenG = openIdx.length;
      for (let comb = 0; comb < sc.status.length; comb++) {
        const pr = conditional(S, sim, i, k, (m, med) => {
          for (let v = 0; v < nOpenG; v++) if (((m >> openIdx[v]) & 1) !== ((comb >> v) & 1)) return false;
          if (sc.vars.length > nOpenG && ((med >> i) & 1) !== ((comb >> nOpenG) & 1)) return false;
          return true;
        });
        if (!pr || pr.n < 5) continue;
        if (sc.status[comb] === 1) { nIn++; check(pr.p === 1, `IN but sim ${pr.p} (case ${c.seed} ${c.tiebreak[0]} team ${i} k ${k} comb ${comb})`); }
        else if (sc.status[comb] === -1) { nOut++; check(pr.p === 0, `OUT but sim ${pr.p} (case ${c.seed} ${c.tiebreak[0]} team ${i} k ${k} comb ${comb})`); }
        else nOpen++;
      }
      // the minimized terms must reproduce the status table exactly
      for (const [val, terms] of [[1, sc.inTerms], [-1, sc.outTerms], [0, sc.openTerms]]) {
        for (let comb = 0; comb < sc.status.length; comb++) {
          const hit = terms.some(t => t.every(({ v, bit }) => ((comb >> v) & 1) === bit));
          check(hit === (sc.status[comb] === val), `cover mismatch case ${c.seed} team ${i} val ${val}`);
        }
      }
    }
  }
}
// fixed results (best / worst case): settled combinations stay settled with the scores drawn given the results, and
// fixing one game agrees with conditioning on it in the free simulation
let nForced = 0;
for (const c of cases) {
  const S = prepare(league(c), { a: 0, b: 1, tau2: 30, c: 1.2, d: 2 });
  const sim = simulate(S, { n: 4000, seed: 7 });
  const openIdx = S.curG.map((g, gi) => gi).filter(gi => !S.curG[gi].final);
  for (const i of [0, Math.floor(S.n / 2), S.n - 1]) for (const k of [c.nPlayoff, ...(S.useDiv ? [DIV] : [])]) {
    const sc = scenarios(S, i, k);
    if (sc) for (const val of [1, -1]) {
      const combs = [...sc.status.keys()].filter(x => sc.status[x] === val).slice(0, 6);
      for (const comb of combs) {
        const fs = simulate(S, { n: 600, seed: 11, force: new Map(openIdx.map((gi, v) => [gi, (comb >> v) & 1])) });
        let hit = 0, tot = 0;
        for (let s = 0; s < fs.N; s++) {
          for (let v = 0; v < openIdx.length; v++) check(((fs.curMask[s] >> openIdx[v]) & 1) === ((comb >> v) & 1), 'forced result not applied');
          if (sc.vars.length > openIdx.length && ((fs.medMask[s] >> i) & 1) !== ((comb >> openIdx.length) & 1)) continue;
          tot++; if (reached(S, fs, s, i, k)) hit++;
        }
        if (!tot) continue;
        nForced++;
        check(val === 1 ? hit === tot : hit === 0, `forced ${val === 1 ? 'IN' : 'OUT'} but ${hit}/${tot} (case ${c.seed} team ${i} comb ${comb})`);
      }
    }
    for (const gi of openIdx.slice(0, 2)) for (const bit of [1, 0]) {
      const pr = conditional(S, sim, i, k, m => ((m >> gi) & 1) === bit);
      if (!pr || pr.n < 400) continue;
      const fs = simulate(S, { n: 4000, seed: 13, force: new Map([[gi, bit]]) });
      let hit = 0; for (let s = 0; s < fs.N; s++) if (reached(S, fs, s, i, k)) hit++;
      const pf = hit / fs.N, se = Math.sqrt(Math.max(pr.p * (1 - pr.p), 0.01) * (1 / pr.n + 1 / fs.N));
      check(Math.abs(pf - pr.p) < 4.5 * se, `forced ${pf.toFixed(3)} vs conditional ${pr.p.toFixed(3)} (case ${c.seed} team ${i} game ${gi})`);
    }
  }
}
console.log(`forced combos checked: ${nForced}`);
// avg / coin baselines run and add up
{
  const inp = league({ n: 10, w: 11, nPlayoff: 6, median: true, seed: 9 });
  for (const mode of ['avg', 'coin']) {
    const sim = simulate(prepare(inp, DEFAULT_HP, mode), { n: 2000 });
    check(Math.abs(sim.teams.reduce((a, t) => a + t.pPlayoff, 0) - 6) < 1e-9, `${mode} sums`);
  }
}
// last week over: every call is settled (the tiebreaks decide every tie) and matches the final standings
let nFinal = 0;
for (const c of cases) for (const tiebreak of CHAINS) {
  const S = prepare(league({ ...c, w: c.R, final: true, tiebreak }), { a: 0, b: 1, tau2: 30, c: 1.2, d: 2 });
  const sim = simulate(S, { n: 1, seed: 3 });
  for (let i = 0; i < S.n; i++) for (const k of [c.nPlayoff, 2, 1, S.n - 1, ...(S.useDiv ? [DIV] : [])]) {
    const sc = scenarios(S, i, k), want = reached(S, sim, 0, i, k) ? 1 : -1;
    nFinal++;
    check(sc && sc.status.length === 1 && sc.status[0] === want, `final week: status ${sc && sc.status[0]} want ${want} (case ${c.seed} ${tiebreak[0]} team ${i} k ${k})`);
  }
}
console.log(`final-week calls checked: ${nFinal}`);
// ESPN's example of the reset: A, B, D tied; B and D never met, so H2H is skipped and B takes the seed on PF; then A and
// D start again from H2H, and D beat A, so D is next although A has more PF
{
  const st = { W: Float64Array.of(7, 7, 7), G: Float64Array.of(12, 12, 12), PF: Float64Array.of(900, 918, 880), PA: new Float64Array(3),
    H: Float64Array.of(0, 1, 0, 0, 0, 0, 1, 0, 0), HG: Float64Array.of(0, 1, 1, 1, 0, 0, 1, 0, 0), DW: new Float64Array(3), DG: new Float64Array(3) };
  const S = { n: 3, div: Int8Array.of(-1, -1, -1), useDiv: false, nDiv: 0, rules: { tiebreak: TIEBREAKS.H2H_RECORD } };
  const { order } = seedOrder(S, st, () => 0.5);
  check(order.join() === '1,2,0', `ESPN reset example: order ${order.join()} want B, D, A (1,2,0)`);
}
console.log(`combos checked: IN ${nIn}, OUT ${nOut}, OPEN ${nOpen}`);
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
