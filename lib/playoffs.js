// Playoff odds + clinch scenarios. Pure functions (no browser APIs), so the same file runs in the extension and in
// Node (test/playoffs.test.mjs). The input is built by lib/season.js.
//
// Model: completed weeks are fixed. The current week uses our matchup model (pre-game or live moments, with the
// within-matchup covariance). Each future week u > w uses the team's best projected lineup from its current roster
// (players on bye removed), turned into a team score distribution by the same player model, then a horizon layer
// fit on 2022-24:  S = a + b*mu + g*(team season avg - league avg) + eta_team + eps,  Var(eps) = c*v + d*(u-w-1),
// eta_team ~ N(0, tau2) shared by the team's future weeks. Seeding follows the league's rules (division winners first, tiebreak chain).
import { oursMatchup, posCode } from './model.js';

export const DEFAULT_HP = { a: 0, b: 1, g: 0, tau2: 0, c: 1, d: 0 };
export const TIEBREAKS = {                 // after win pct
  sleeper: ['PF'],
  TOTAL_POINTS_SCORED: ['PF', 'H2H', 'DIV', 'PA'],
  H2H_RECORD: ['H2H', 'PF', 'DIV', 'PA'],
  INTRA_DIVISION_RECORD: ['DIV', 'H2H', 'PF', 'PA'],
};

// ------------------------------------------------------------------------------------------------ random numbers
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(u) {
  let spare = null;
  return () => {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let a, b, r;
    do { a = 2 * u() - 1; b = 2 * u() - 1; r = a * a + b * b; } while (r >= 1 || r === 0);
    const f = Math.sqrt(-2 * Math.log(r) / r);
    spare = b * f;
    return a * f;
  };
}
// normal CDF (erfc of Numerical Recipes, relative error < 1.2e-7 in both tails) and its inverse (Acklam, ~1e-9)
function Phi(x) {
  const y = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.5 * y);
  const r = t * Math.exp(-y * y - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806
    + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? 1 - 0.5 * r : 0.5 * r;
}
function PhiInv(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const tail = q => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
// a draw of (sa, sb) from the game's bivariate normal, conditional on side a winning (aWins = 1) or losing (0):
// the margin from its truncated normal, then the total given the margin
export function forcedPair(g, aWins, u, z) {
  const vd = g.va + g.vb - 2 * g.c, vs = g.va + g.vb + 2 * g.c, md = g.ma - g.mb;
  if (!(vd > 0)) return [g.ma, g.mb];
  const sd = Math.sqrt(vd), L = -md / sd;            // standardized margin must be > L (a wins) or < L (b wins)
  const mass = aWins ? Phi(-L) : Phi(L);
  let t;
  if (mass > 1e-280) {
    const q = Math.max(u() * mass, 1e-300);
    t = aWins ? -PhiInv(q) : PhiInv(q);
  } else t = L + (aWins ? 1 : -1) * -Math.log(1 - u()) / Math.max(Math.abs(L), 1);   // deep tail: exponential approx
  const dd = md + sd * t;
  const cov = g.va - g.vb;
  const s = g.ma + g.mb + (cov / vd) * (dd - md) + Math.sqrt(Math.max(vs - cov * cov / vd, 0)) * z();
  return [(s + dd) / 2, (s - dd) / 2];
}

// ------------------------------------------------------------------------------------------------ lineups
const ELIG = {
  QB: ['QB'], RB: ['RB'], WR: ['WR'], TE: ['TE'], K: ['K'], DEF: ['DEF'],
  FLEX: ['RB', 'WR', 'TE'], WRRB_FLEX: ['RB', 'WR'], REC_FLEX: ['WR', 'TE'], SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
};
// Greedy best lineup by projection: single-position slots first, then flex slots from most to least restrictive.
export function bestLineup(players, slots) {
  const pool = players.filter(p => p.m > 0).sort((x, y) => y.m - x.m);
  const used = new Uint8Array(pool.length);
  const order = slots.map((s, i) => [s, i]).filter(([s]) => ELIG[s])
    .sort((x, y) => ELIG[x[0]].length - ELIG[y[0]].length || x[1] - y[1]);
  const out = [];
  for (const [s] of order) {
    const e = ELIG[s];
    for (let j = 0; j < pool.length; j++) {
      if (!used[j] && e.includes(pool[j].pos)) { used[j] = 1; out.push(pool[j]); break; }
    }
  }
  return out;
}

// team score moments of a set of starters (one side), pre-game
function teamMoments(lineup, rec, key, oppOf) {
  if (!lineup.length) return [0, 0];
  const st = lineup.map(p => {
    const t = p.nfl == null ? -1 : key(p.nfl);
    const o = p.nfl == null || !oppOf ? -2 : (oppOf(p.nfl) == null ? -2 : key(oppOf(p.nfl)));
    return { side: 0, pos: posCode(p.pos), m: p.m, x: 0, f: 1, hasGame: true, kicked: false, alive: true, team: t, opp: o, rec, live: {} };
  });
  const r = oursMatchup(st);
  return [r.mean[0], r.sd * r.sd];
}

// ------------------------------------------------------------------------------------------------ preparation
export function prepare(input, hp = DEFAULT_HP, mode = 'ours') {
  const ids = input.teams.map(t => t.id);
  const n = ids.length;
  const ix = new Map(ids.map((id, i) => [String(id), i]));
  const at = id => ix.get(String(id));
  const divRaw = input.teams.map(t => (t.div == null ? null : String(t.div)));
  const divNames = [...new Set(divRaw.filter(d => d != null))];
  const div = Int8Array.from(divRaw, d => (d == null ? -1 : divNames.indexOf(d)));
  const rules = input.rules;
  const useDiv = !!rules.divWinnersFirst && divNames.length >= 2;
  const w = input.week, R = input.lastRegWeek;

  // NFL team keys -> small ints (the player model only compares them)
  const keys = new Map();
  const key = k => { const s = String(k); if (!keys.has(s)) keys.set(s, keys.size); return keys.get(s); };

  const base = { W: new Float64Array(n), G: new Float64Array(n), PF: new Float64Array(n), PA: new Float64Array(n),
    H: new Float64Array(n * n), HG: new Float64Array(n * n), DW: new Float64Array(n), DG: new Float64Array(n) };
  const ws = input.weekScores || {};
  const past = [], cur = [], fut = [];
  for (const g of input.games) {
    const a = at(g.a), b = at(g.b);
    if (a == null || b == null) continue;
    if (g.week < w) past.push({ week: g.week, a, b });
    else if (g.week === w) cur.push({ a, b });
    else if (g.week <= R) fut.push({ week: g.week, a, b });
  }
  for (const g of past) {
    const s = ws[g.week] || {};
    const sa = Number(s[ids[g.a]]), sb = Number(s[ids[g.b]]);
    if (!Number.isFinite(sa) || !Number.isFinite(sb)) continue;
    applyGame(base, n, div, g.a, g.b, sa, sb);
  }
  // season-to-date team averages (for the baselines and for teams without data)
  const avg = new Float64Array(n), cnt = new Float64Array(n);
  let sumsq = 0, nres = 0;
  for (const wk of Object.keys(ws)) {
    if (Number(wk) >= w) continue;
    const s = ws[wk];
    if (rules.median) applyMedian(base, ids.map(id => Number(s[id])));
    ids.forEach((id, i) => { const v = Number(s[id]); if (Number.isFinite(v)) { avg[i] += v; cnt[i]++; } });
  }
  for (let i = 0; i < n; i++) avg[i] = cnt[i] ? avg[i] / cnt[i] : 0;
  const withAvg = Array.from(cnt).filter(c => c > 0).length;
  const lavg = withAvg ? avg.reduce((x, v, i) => x + (cnt[i] ? v : 0), 0) / withAvg : 0;
  for (const wk of Object.keys(ws)) {
    if (Number(wk) >= w) continue;
    ids.forEach((id, i) => { const v = Number(ws[wk][id]); if (Number.isFinite(v) && cnt[i] > 1) { sumsq += (v - avg[i]) ** 2; nres++; } });
  }
  const sdAvg = nres > 1 ? Math.sqrt(sumsq / (nres - n)) : 25;

  // current week: [{a, b, ma, mb, va, vb, c, final, sa, sb}]
  const curG = [];
  const curTeam = Array.from({ length: n }, () => null);
  if (input.current && input.current.games) {
    for (const g of input.current.games) {
      const a = at(g.a), b = at(g.b);
      if (a == null || b == null) continue;
      curG.push({ a, b, ma: g.ma, mb: g.mb, va: Math.max(g.va, 0), vb: Math.max(g.vb, 0), c: g.c || 0, final: !!g.final });
    }
  } else if (input.current && input.current.starters) {
    const by = new Map();
    for (const s of input.current.starters) { const t = at(s.tid); if (t == null) continue; if (!by.has(t)) by.set(t, []); by.get(t).push(s); }
    const mk = (list, side) => (list || []).map(s => ({ side, pos: posCode(s.pos), m: s.m, x: 0, f: 1, hasGame: s.nfl != null,
      kicked: false, alive: true, team: s.nfl == null ? -1 : key(s.nfl), opp: s.opp == null ? -2 : key(s.opp), rec: input.rec, live: {} }));
    const one = st => { if (!st.length) return [0, 0]; const r = oursMatchup(st); return [r.mean[0] + r.mean[1], r.sd * r.sd]; };
    for (const g of cur) {
      const A = mk(by.get(g.a), 0), B = mk(by.get(g.b), 1);
      const [ma, va] = one(A), [mb, vb] = one(B.map(s => ({ ...s, side: 0 })));
      const vd = A.length + B.length ? oursMatchup(A.concat(B)).sd ** 2 : 0;
      curG.push({ a: g.a, b: g.b, ma, mb, va, vb, c: (va + vb - vd) / 2, final: false });
    }
  }
  for (const g of curG) {
    const lim = 0.999 * Math.sqrt(g.va * g.vb);
    g.c = Math.max(-lim, Math.min(lim, g.c));
    curTeam[g.a] = [g.ma, g.va]; curTeam[g.b] = [g.mb, g.vb];
  }

  // future weeks: team moments from the best lineup of the current roster
  const weeks = [...new Set(fut.map(g => g.week))].sort((x, y) => x - y);
  const fmu = new Map(), fsd = new Map();
  for (const u of weeks) {
    const nflU = input.nfl && input.nfl[u];
    const oppOf = nflU ? t => nflU[t] : null;
    const mu = new Float64Array(n), sd = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (mode === 'avg') { mu[i] = avg[i]; sd[i] = sdAvg; continue; }
      const roster = (input.rosters && input.rosters[ids[i]]) || [];
      const avail = nflU ? roster.filter(p => p.nfl != null && nflU[p.nfl] != null) : roster;
      const [m, v] = teamMoments(bestLineup(avail, input.slots || []), input.rec, key, oppOf);
      const h = u - w;
      mu[i] = hp.a + hp.b * m + (hp.g || 0) * (cnt[i] ? avg[i] - lavg : 0);
      sd[i] = Math.sqrt(Math.max(hp.c * v + hp.d * (h - 1), 0));
    }
    fmu.set(u, mu); fsd.set(u, sd);
  }
  if (mode === 'avg') for (const g of curG) {
    g.ma = avg[g.a]; g.mb = avg[g.b]; g.va = g.vb = sdAvg * sdAvg; g.c = 0;
    curTeam[g.a] = [g.ma, g.va]; curTeam[g.b] = [g.mb, g.vb];
  }
  return { input, ids, n, ix, div, nDiv: useDiv ? divNames.length : 0, useDiv, rules, w, R, base, cur, curG, curTeam,
    fut, weeks, fmu, fsd, hp, mode, avg, sdAvg,
    tau: mode === 'ours' ? Math.sqrt(Math.max(hp.tau2, 0)) : 0 };
}

function applyGame(st, n, div, a, b, sa, sb, result = null) {
  st.G[a]++; st.G[b]++;
  st.PF[a] += sa; st.PF[b] += sb; st.PA[a] += sb; st.PA[b] += sa;
  const ra = result != null ? result : sa > sb ? 1 : sa < sb ? 0 : 0.5;
  st.W[a] += ra; st.W[b] += 1 - ra;
  st.H[a * n + b] += ra; st.H[b * n + a] += 1 - ra;
  st.HG[a * n + b]++; st.HG[b * n + a]++;
  if (div[a] >= 0 && div[a] === div[b]) { st.DG[a]++; st.DG[b]++; st.DW[a] += ra; st.DW[b] += 1 - ra; }
}
// weekly game against the league median (Sleeper "league_average_match"); returns bitmask of teams above it
function applyMedian(st, sc) {
  const v = sc.filter(Number.isFinite).sort((x, y) => x - y);
  if (!v.length) return 0;
  const k = v.length;
  const med = k % 2 ? v[(k - 1) / 2] : (v[k / 2 - 1] + v[k / 2]) / 2;
  let mask = 0;
  sc.forEach((s, i) => {
    if (!Number.isFinite(s)) return;
    st.G[i]++;
    if (s > med) { st.W[i]++; mask |= 1 << i; } else if (s === med) st.W[i] += 0.5;
  });
  return mask;
}

// ------------------------------------------------------------------------------------------------ seeding
// Standings as both sites publish them: division winners first (each division's best team), then everyone else, each
// group by win pct. Teams tied on win pct are seeded one at a time by the league's tiebreak chain, and after each seed
// the chain starts again from its first step for the teams still tied (ESPN's procedure; Sleeper's only tiebreak is
// PF, so its order is the same either way). H2H counts only when every pair of the tied teams met equally often.
// Returns team indices in seed order (1st = #1 seed) plus the set of division winners.
export function seedOrder(S, st, coin) {
  const { n, div } = S;
  const all = Array.from({ length: n }, (_, i) => i);
  const chain = chainOf(S);
  const sortGroup = g => sortTeams(S, st, g, chain, coin);
  if (!S.useDiv) return { order: sortGroup(all), winners: null };
  const winners = [];
  for (let d = 0; d < S.nDiv; d++) {
    const mem = all.filter(i => div[i] === d);
    if (mem.length) winners.push(sortGroup(mem)[0]);
  }
  const isW = new Uint8Array(n); winners.forEach(i => { isW[i] = 1; });
  return { order: sortGroup(winners).concat(sortGroup(all.filter(i => !isW[i]))), winners: isW };
}
const chainOf = S => [...(S.rules.tiebreak || ['PF']), 'COIN'];
const pctOf = (st, i) => (st.G[i] ? st.W[i] / st.G[i] : 0);
function sortTeams(S, st, group, chain, coin) {
  const v = new Map(group.map(i => [i, pctOf(st, i)]));
  const sorted = group.slice().sort((x, y) => v.get(y) - v.get(x));
  const out = [];
  for (let s = 0; s < sorted.length;) {
    let e = s + 1;
    while (e < sorted.length && Math.abs(v.get(sorted[e]) - v.get(sorted[s])) < 1e-9) e++;
    let run = sorted.slice(s, e);
    while (run.length > 1) { const t = pickTop(S, st, run, chain, coin); out.push(t); run = run.filter(x => x !== t); }
    out.push(...run);
    s = e;
  }
  return out;
}
// the next seed among teams tied on win pct: each step of the chain keeps only the teams best on it
function pickTop(S, st, group, chain, coin) {
  let c = group;
  for (const k of chain) {
    if (c.length === 1) break;
    const v = tieValues(S, st, c, k, coin);
    if (!v) continue;
    let best = -Infinity;
    for (const x of v) if (x > best) best = x;
    c = c.filter((_, j) => v[j] > best - 1e-9);
  }
  return c[0];
}
// one tiebreak step's values for the teams in c (higher is better), or null when the step does not apply
function tieValues(S, st, c, k, coin) {
  const n = S.n;
  if (k === 'PF') return c.map(i => st.PF[i]);
  if (k === 'PA') return c.map(i => st.PA[i]);            // more points against wins (ESPN)
  if (k === 'DIV') return c.map(i => (st.DG[i] ? st.DW[i] / st.DG[i] : 0));
  if (k === 'COIN') return c.map(() => coin());
  if (k === 'H2H') {                                       // wins against the other tied teams, if all met equally often
    let ref = null;
    for (const i of c) for (const j of c) {
      if (i === j) continue;
      const g = st.HG[i * n + j];
      if (ref == null) ref = g; else if (g !== ref) return null;
    }
    if (!ref) return null;
    return c.map(i => c.reduce((a, j) => a + (j === i ? 0 : st.H[i * n + j]), 0));
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ simulation
// Returns per-team odds plus the raw draws needed for conditional odds (rooting guide, scenario percentages).
// force: Map(current-week game index -> 1 if side a wins, 0 if side b wins) fixes those results, with the scores
// drawn conditional on them (best / worst case).
export function simulate(S, { n: N = 10000, seed = 12345, force = null } = {}) {
  const { n, div, base, curG, fut, weeks, fmu, fsd, tau, rules } = S;
  const u = mulberry(seed), z = gauss(u);
  const st = { W: new Float64Array(n), G: new Float64Array(n), PF: new Float64Array(n), PA: new Float64Array(n),
    H: new Float64Array(n * n), HG: new Float64Array(n * n), DW: new Float64Array(n), DG: new Float64Array(n) };
  const ranks = new Uint8Array(N * n), curMask = new Uint32Array(N), medMask = new Uint32Array(N);
  const divWin = new Uint32Array(n), dwon = S.useDiv ? new Uint8Array(N * n) : null;
  const eta = new Float64Array(n), sc = new Float64Array(n);
  const futBy = new Map(weeks.map(wk => [wk, fut.filter(g => g.week === wk)]));
  const coinFlip = S.mode === 'coin';
  for (let s = 0; s < N; s++) {
    for (const k of Object.keys(st)) st[k].set(base[k]);
    for (let i = 0; i < n; i++) eta[i] = tau * z();
    // current week
    let mask = 0;
    sc.fill(NaN);
    curG.forEach((g, gi) => {
      let sa, sb, res = null;
      const f = force && !g.final ? force.get(gi) : undefined;
      if (coinFlip) { sa = S.avg[g.a]; sb = S.avg[g.b]; res = f !== undefined ? f : u() < 0.5 ? 1 : 0; }
      else if (f !== undefined) [sa, sb] = forcedPair(g, f, u, z);
      else {
        const sA = Math.sqrt(g.va), sB = Math.sqrt(g.vb);
        const z1 = z(), z2 = z();
        const rho = sA > 0 && sB > 0 ? g.c / (sA * sB) : 0;
        sa = g.ma + sA * z1;
        sb = g.mb + sB * (rho * z1 + Math.sqrt(Math.max(1 - rho * rho, 0)) * z2);
      }
      sc[g.a] = sa; sc[g.b] = sb;
      applyGame(st, n, div, g.a, g.b, sa, sb, res);
      if (res != null ? res === 1 : sa > sb) mask |= 1 << gi;
    });
    if (rules.median && curG.length) {
      if (coinFlip) for (let i = 0; i < n; i++) sc[i] = u();
      else for (let i = 0; i < n; i++) if (!Number.isFinite(sc[i]) && S.curTeam[i]) sc[i] = S.curTeam[i][0] + Math.sqrt(S.curTeam[i][1]) * z();
      medMask[s] = applyMedian(st, Array.from(sc));
    }
    curMask[s] = mask;
    // future weeks
    for (const wk of weeks) {
      const mu = fmu.get(wk), sd = fsd.get(wk);
      for (let i = 0; i < n; i++) sc[i] = coinFlip ? S.avg[i] : mu[i] + eta[i] + sd[i] * z();
      for (const g of futBy.get(wk)) applyGame(st, n, div, g.a, g.b, sc[g.a], sc[g.b], coinFlip ? (u() < 0.5 ? 1 : 0) : null);
      if (rules.median) {
        if (coinFlip) for (let i = 0; i < n; i++) sc[i] = u();   // random half beat the median; PF already added
        applyMedian(st, Array.from(sc));
      }
    }
    const { order, winners } = seedOrder(S, st, u);
    for (let r = 0; r < n; r++) ranks[s * n + order[r]] = r + 1;
    if (winners) for (let i = 0; i < n; i++) { divWin[i] += winners[i]; dwon[s * n + i] = winners[i]; }
  }
  const nP = rules.nPlayoff, nB = rules.nBye || 0;
  const teams = S.ids.map((id, i) => {
    const rank = new Float64Array(n);
    let po = 0, bye = 0, first = 0;
    for (let s = 0; s < N; s++) {
      const r = ranks[s * n + i];
      rank[r - 1]++;
      if (r <= nP) po++;
      if (r <= nB) bye++;
      if (r === 1) first++;
    }
    return { id, pPlayoff: po / N, pBye: nB ? bye / N : null, pFirst: first / N, pDiv: S.useDiv ? divWin[i] / N : null,
      rank: Array.from(rank, c => c / N) };
  });
  return { N, teams, ranks, curMask, medMask, dwon };
}

// A stake is k: finish within k (k = 1 the #1 seed, k = n - 1 anywhere but last), or DIV: win the division.
export const DIV = 'div';
// did team i reach stake k in simulated season s
export const reached = (S, sim, s, i, k) => (k === DIV ? sim.dwon[s * S.n + i] === 1 : sim.ranks[s * S.n + i] <= k);

// P(team i reaches stake k | predicate on this week's results)
export function conditional(S, sim, i, k, pred) {
  let hit = 0, tot = 0;
  for (let s = 0; s < sim.N; s++) {
    if (!pred(sim.curMask[s], sim.medMask[s])) continue;
    tot++;
    if (reached(S, sim, s, i, k)) hit++;
  }
  return tot ? { p: hit / tot, n: tot } : null;
}

// Rooting guide: for each game this week, P(team i reaches stake k) if side a wins vs if side b wins.
export function rooting(S, sim, i, k) {
  return S.curG.map((g, gi) => {
    const pa = conditional(S, sim, i, k, m => (m >> gi) & 1);
    const pb = conditional(S, sim, i, k, m => !((m >> gi) & 1));
    return { gi, a: S.ids[g.a], b: S.ids[g.b], mine: g.a === i || g.b === i, pA: pa && pa.p, pB: pb && pb.p };
  });
}

// ------------------------------------------------------------------------------------------------ exact scenarios
// Variables: this week's undecided games (+ the team's own median result). Each combination of this week's results is
// classified as IN (clinched whatever happens after), OUT (eliminated whatever happens after) or OPEN, over every result
// of the remaining games. A tie in win pct is settled by the league's tiebreak chain wherever that is already certain:
// H2H and division record exactly (they follow from the results), PF once a lead can't be overturned (games final, or a
// lead beyond PF_Z standard deviations of the remaining scores). Whatever is still undecided (PF too close, PA, coin
// flip) goes against the team for a clinch and for it for an elimination. The weekly median game is relaxed the same
// way (all other teams win it / all lose it); then H2H and division record are not used, since the tied groups aren't
// known. Every call is safe in that sense. For the division (k = DIV) the same test runs on the team's division only:
// IN when no division rival can finish ahead of it, OUT when one surely does.
export const MAX_ENUM_GAMES = 20;
// PF leads count from 8 sd of the remaining-score difference: in 2022-24 (300k team pairs, every week of the season)
// the largest swing against the model was 7.3 sd (scratch/pf_tails.py in the research repo).
export const PF_Z = 8;
export function scenarios(S, i, k) {
  const { n, div, base, rules } = S;
  const isDiv = k === DIV;
  if (isDiv ? !(S.useDiv && div[i] >= 0) : !(k > 0) || k >= n) return null;
  const mates = isDiv ? Array.from({ length: n }, (_, t) => t).filter(t => div[t] === div[i]) : null;
  const curOpen = S.curG.map((g, gi) => ({ ...g, gi })).filter(g => !g.final);
  const F = S.fut.length;
  const useMed = !!rules.median;
  // this week over: its median game is decided too (from the final scores), so it isn't a variable
  const curDone = S.curG.length > 0 && !curOpen.length;
  const vars = curOpen.length + (useMed && S.curG.length && !curDone ? 1 : 0);
  if (curOpen.length + F > MAX_ENUM_GAMES) return null;
  const medWeeksFut = useMed ? S.weeks.length : 0;
  const medCur = useMed && S.curG.length && !curDone ? 1 : 0;
  // fixed wins: completed weeks + finished games this week
  const W0 = Float64Array.from(base.W);
  for (const g of S.curG) if (g.final) { if (g.ma > g.mb) W0[g.a]++; else if (g.mb > g.ma) W0[g.b]++; else { W0[g.a] += 0.5; W0[g.b] += 0.5; } }
  if (useMed && curDone) {
    const sc = new Array(n).fill(NaN);
    for (const g of S.curG) { sc[g.a] = g.ma; sc[g.b] = g.mb; }
    applyMedian({ W: W0, G: new Float64Array(n) }, sc);
  }
  // future win deltas for every outcome of the future games
  const nf = 1 << F;
  const D = new Float32Array(nf * n);
  for (let f = 0; f < nf; f++) S.fut.forEach((g, j) => { D[f * n + ((f >> j) & 1 ? g.a : g.b)]++; });
  const divs = S.useDiv ? S.nDiv : 0;
  const W = new Float64Array(n);
  const T = tieCtx(S), exactRec = !medCur && !medWeeksFut;   // records exact unless median games are still relaxed
  // wins only first (ties against / for the team, cheap); the tiebreak chain only where that leaves it open
  const ahead = (c, f) => {
    const st = outcomeRecords(S, T, W, c, f, curOpen, exactRec);
    return isDiv ? placeIn(S, T, st, i, mates, exactRec) : tbAhead(S, T, i, st, exactRec);
  };
  // on wins alone: sure to finish within k (worst case), or can still (best case)
  const kk = isDiv ? 1 : k;
  const sure = isDiv ? W => mates.every(t => t === i || W[t] < W[i]) : W => inWorst(W, i, k, div, divs);
  const can = isDiv ? W => mates.every(t => t === i || W[t] <= W[i]) : W => possibleBest(W, i, k, div, divs);
  const status = new Int8Array(1 << vars);          // 1 IN, -1 OUT, 0 OPEN
  for (let c = 0; c < 1 << vars; c++) {
    const Wc = Float64Array.from(W0);
    curOpen.forEach((g, j) => { Wc[(c >> j) & 1 ? g.a : g.b]++; });
    const myMed = medCur ? (c >> curOpen.length) & 1 : 0;
    let allIn = true, allOut = true;
    for (let f = 0; f < nf && (allIn || allOut); f++) {
      // worst case for i
      for (let t = 0; t < n; t++) W[t] = Wc[t] + D[f * n + t] + (t === i ? myMed : medCur + medWeeksFut);
      if (allIn && !sure(W) && !(ahead(c, f)[1] < kk)) allIn = false;
      for (let t = 0; t < n; t++) W[t] = Wc[t] + D[f * n + t] + (t === i ? myMed + medWeeksFut : 0);
      if (allOut && can(W) && !(ahead(c, f)[0] >= kk)) allOut = false;
    }
    status[c] = allIn ? 1 : allOut ? -1 : 0;
  }
  const lits = curOpen.map(g => ({ gi: g.gi, a: S.ids[g.a], b: S.ids[g.b] }));
  if (medCur) lits.push({ median: true });
  const cover = val => minimize(status, vars, val);
  const all = v => status.every(s => s === v);
  return { k, vars: lits, status, clinched: all(1), eliminated: all(-1), final: F === 0,
    inTerms: cover(1), outTerms: cover(-1), openTerms: cover(0) };
}
function divMax(W, div, divs, skip) {
  const mx = new Float64Array(divs).fill(-Infinity);
  for (let t = 0; t < W.length; t++) if (t !== skip && div[t] >= 0) mx[div[t]] = Math.max(mx[div[t]], W[t]);
  return mx;
}
function inWorst(W, i, k, div, divs) {
  const wi = W[i];
  if (!divs) { let c = 0; for (let t = 0; t < W.length; t++) if (t !== i && W[t] >= wi) c++; return c < k; }
  const mx = divMax(W, div, divs, i);
  if (mx[div[i]] < wi) {                         // sure division winner
    if (k >= divs) return true;
    let c = 0; for (let d = 0; d < divs; d++) if (d !== div[i] && mx[d] >= wi) c++;
    return c < k;
  }
  const wild = k - divs;
  if (wild <= 0) return false;
  let c = 0; for (let t = 0; t < W.length; t++) if (t !== i && W[t] >= wi) c++;
  for (let d = 0; d < divs; d++) if (mx[d] >= wi) c--;
  return c < wild;
}
function possibleBest(W, i, k, div, divs) {
  const wi = W[i];
  if (!divs) { let c = 0; for (let t = 0; t < W.length; t++) if (t !== i && W[t] > wi) c++; return c < k; }
  const mx = divMax(W, div, divs, i);
  if (mx[div[i]] <= wi) {                        // can win the division
    if (k >= divs) return true;
    let c = 0; for (let d = 0; d < divs; d++) if (d !== div[i] && mx[d] > wi) c++;
    return c < k;
  }
  const wild = k - divs;
  if (wild <= 0) return false;
  let c = 0; for (let t = 0; t < W.length; t++) if (t !== i && W[t] > wi) c++;
  for (let d = 0; d < divs; d++) if (mx[d] > wi) c--;
  return c < wild;
}

// What the tiebreaks need that doesn't depend on the results: which PF leads are safe, games played at the end.
function tieCtx(S) {
  if (S._tie) return S._tie;
  const { n, base, curG, weeks, fmu, fsd, tau } = S;
  // PF at the end of the regular season: mean and variance per team, covariance inside this week's games
  const m = Float64Array.from(base.PF), v = new Float64Array(n), cov = new Map();
  for (const g of curG) {
    m[g.a] += g.ma; m[g.b] += g.mb; v[g.a] += g.va; v[g.b] += g.vb;
    cov.set(g.a * n + g.b, g.c); cov.set(g.b * n + g.a, g.c);
  }
  for (const u of weeks) { const mu = fmu.get(u), sd = fsd.get(u); for (let t = 0; t < n; t++) { m[t] += mu[t]; v[t] += sd[t] * sd[t]; } }
  for (let t = 0; t < n; t++) v[t] += weeks.length ** 2 * tau * tau;
  const lead = new Int8Array(n * n);                 // lead[j*n+t]: 1 = j surely ends with more PF than t, -1 fewer, 0 either
  for (let t = 0; t < n; t++) for (let j = 0; j < n; j++) {
    if (j === t) continue;
    const d = m[j] - m[t], s = Math.sqrt(Math.max(v[t] + v[j] - 2 * (cov.get(j * n + t) || 0), 0));
    lead[j * n + t] = d - PF_Z * s > 1e-9 ? 1 : d + PF_Z * s < -1e-9 ? -1 : 0;
  }
  const G = Float64Array.from(base.G);
  for (const g of curG) { G[g.a]++; G[g.b]++; }
  for (const g of S.fut) { G[g.a]++; G[g.b]++; }
  if (S.rules.median) for (let t = 0; t < n; t++) G[t] += (curG.length ? 1 : 0) + weeks.length;
  const chain = chainOf(S);
  S._tie = { lead, G, chain, discrete: chain.includes('H2H') || chain.includes('DIV') };
  return S._tie;
}
// records at the end of the regular season for one set of results (c: this week's open games, f: later games);
// H2H and division records only when the chain uses them and they are known (no median relaxation)
function outcomeRecords(S, T, W, c, f, curOpen, exactRec) {
  const st = { W, G: T.G };
  if (!exactRec || !T.discrete) return st;
  const n = S.n, div = S.div, b = S.base;
  const H = Float64Array.from(b.H), HG = Float64Array.from(b.HG), DW = Float64Array.from(b.DW), DG = Float64Array.from(b.DG);
  const add = (x, y, r) => {
    H[x * n + y] += r; H[y * n + x] += 1 - r; HG[x * n + y]++; HG[y * n + x]++;
    if (div[x] >= 0 && div[x] === div[y]) { DG[x]++; DG[y]++; DW[x] += r; DW[y] += 1 - r; }
  };
  for (const g of S.curG) if (g.final) add(g.a, g.b, g.ma > g.mb ? 1 : g.ma < g.mb ? 0 : 0.5);
  curOpen.forEach((g, j) => add(g.a, g.b, (c >> j) & 1));
  S.fut.forEach((g, j) => add(g.a, g.b, (f >> j) & 1));
  return Object.assign(st, { H, HG, DW, DG });
}
// Teams in `set` (which holds i) that can be sorted ahead of i, [fewest, most]: win pct, then the tiebreaks.
function placeIn(S, T, st, i, set, exactRec) {
  const p = pctOf(st, i), grp = [i];
  let above = 0;
  for (const t of set) {
    if (t === i) continue;
    const d = pctOf(st, t) - p;
    if (d > 1e-9) above++; else if (d > -1e-9) grp.push(t);
  }
  const [a, b] = tiedAhead(S, T, st, grp, i, exactRec);
  return [above + a, above + b];
}
// Teams that can finish ahead of team i, [fewest, most], for one set of results, with the seeding of seedOrder.
// Division winners: every team that can come out on top of its division is tried (they are few).
function tbAhead(S, T, i, st, exactRec) {
  const n = S.n, all = Array.from({ length: n }, (_, t) => t);
  const within = set => placeIn(S, T, st, i, set, exactRec);
  if (!S.useDiv) return within(all);
  const pw = [];
  for (let d = 0; d < S.nDiv; d++) {
    const mem = all.filter(t => S.div[t] === d);
    if (!mem.length) continue;
    let best = -Infinity;
    for (const t of mem) best = Math.max(best, pctOf(st, t));
    const top = mem.filter(t => pctOf(st, t) > best - 1e-9);
    pw.push(top.length === 1 ? top : top.filter(t => tiedAhead(S, T, st, top, t, exactRec)[0] === 0));
  }
  if (pw.reduce((a, p) => a * p.length, 1) > 64) return [0, n - 1];
  let lo = Infinity, hi = -Infinity;
  const pick = (d, won) => {
    if (d === pw.length) {
      let r;
      if (won.includes(i)) r = within(won);
      else { const [a, b] = within(all.filter(t => !won.includes(t))); r = [won.length + a, won.length + b]; }
      lo = Math.min(lo, r[0]); hi = Math.max(hi, r[1]);
      return;
    }
    for (const t of pw[d]) { won.push(t); pick(d + 1, won); won.pop(); }
  };
  pick(0, []);
  return [lo, hi];
}
// Inside a group tied on win pct (grp, which holds i): how many can be seeded ahead of i, [fewest, most], over every PF
// order that respects the safe leads. When PF is the first step (Sleeper, ESPN's default) the PF order is the seed order.
function tiedAhead(S, T, st, grp, i, exactRec) {
  const m = grp.length, n = S.n, lead = T.lead;
  if (m === 1) return [0, 0];
  if (T.chain[0] === 'PF') {
    let sure = 0, cant = 0;
    for (const j of grp) if (j !== i) { if (lead[j * n + i] === 1) sure++; else if (lead[j * n + i] === -1) cant++; }
    return [sure, m - 1 - cant];
  }
  if (!exactRec || m > 6) return [0, m - 1];
  // H2H or division record first: try every PF order (a stand-in rank; PF is never tied in one) and seed the group
  const order = [], used = new Uint8Array(m), pf = new Float64Array(n), s2 = { ...st, PF: pf };
  let lo = m, hi = -1;
  const rec = () => {
    if (lo === 0 && hi === m - 1) return;
    if (order.length === m) {
      order.forEach((t, r) => { pf[t] = m - r; });
      let run = grp.slice(), pos = 0;
      while (run.length > 1) {
        const t = pickTop(S, s2, run, T.chain, () => 0);
        if (t === i) break;
        pos++; run = run.filter(x => x !== t);
      }
      lo = Math.min(lo, pos); hi = Math.max(hi, pos);
      return;
    }
    for (let x = 0; x < m; x++) {
      if (used[x]) continue;
      const t = grp[x];
      let ok = true;                                 // t can have the next-most PF only if no team left surely has more
      for (let y = 0; y < m && ok; y++) if (!used[y] && y !== x && lead[grp[y] * n + t] === 1) ok = false;
      if (!ok) continue;
      used[x] = 1; order.push(t); rec(); order.pop(); used[x] = 0;
    }
  };
  rec();
  return [lo, hi];
}

// Quine-McCluskey + greedy cover: the combinations with status === val as a short OR of AND-terms.
// A term is [{v: variable index, bit: 0|1}, ...].
function minimize(status, nv, val) {
  const on = [];
  for (let c = 0; c < status.length; c++) if (status[c] === val) on.push(c);
  if (!on.length) return [];
  if (on.length === status.length) return [[]];
  const full = (1 << nv) - 1;
  let cur = new Map(on.map(c => [`${c}|0`, { v: c, dc: 0 }]));
  const primes = [];
  while (cur.size) {
    const next = new Map(), used = new Set();
    const arr = [...cur.values()];
    for (let x = 0; x < arr.length; x++) for (let y = x + 1; y < arr.length; y++) {
      const A = arr[x], B = arr[y];
      if (A.dc !== B.dc) continue;
      const diff = A.v ^ B.v;
      if (diff && !(diff & (diff - 1))) {
        const t = { v: A.v & ~diff, dc: A.dc | diff };
        next.set(`${t.v}|${t.dc}`, t);
        used.add(`${A.v}|${A.dc}`); used.add(`${B.v}|${B.dc}`);
      }
    }
    for (const t of arr) if (!used.has(`${t.v}|${t.dc}`)) primes.push(t);
    cur = next;
  }
  const covers = (p, c) => (c & ~p.dc & full) === (p.v & ~p.dc & full);
  const left = new Set(on), chosen = [];
  while (left.size) {
    let best = null, bestN = -1;
    for (const p of primes) {
      let k = 0; for (const c of left) if (covers(p, c)) k++;
      const lits = nv - popcount(p.dc);
      if (k > bestN || (k === bestN && best && lits < nv - popcount(best.dc))) { best = p; bestN = k; }
    }
    chosen.push(best);
    for (const c of [...left]) if (covers(best, c)) left.delete(c);
  }
  return chosen.map(p => {
    const t = [];
    for (let v = 0; v < nv; v++) if (!((p.dc >> v) & 1)) t.push({ v, bit: (p.v >> v) & 1 });
    return t;
  }).sort((x, y) => x.length - y.length);
}
function popcount(x) { let c = 0; while (x) { x &= x - 1; c++; } return c; }

// sim probability that team i reaches stake k given a scenario term
export function termProb(S, sim, i, k, term, nOpenGames, curOpenIdx) {
  return conditional(S, sim, i, k, (m, med) => term.every(({ v, bit }) =>
    v < nOpenGames ? (((m >> curOpenIdx[v]) & 1) === bit) : (((med >> i) & 1) === bit)));
}
