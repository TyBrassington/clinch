// Win-probability model: a line-by-line port of the backtested Python model (pre-game, in-game, matchup) plus the
// apps' own formulas (ESPN and Sleeper, as found in their web clients). Pure functions, no browser APIs, so the same
// file runs in the extension and in the Node parity test (test/parity.test.mjs).
import P from './params.js';

const POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const PRESETS = [['STD', 0.0], ['HALF', 0.5], ['PPR', 1.0]];
const fin = v => typeof v === 'number' && Number.isFinite(v);
const clip = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = v => (v == null ? NaN : Number(v));

// ---------------------------------------------------------------- normal CDF (W. J. Cody's erfc, |err| < 1e-15)
function erfc(x) {
  const ax = Math.abs(x);
  let r;
  if (ax < 0.5) {
    const t = x * x;
    const top = (((0.185777706184603153 * t + 3.16112374387056560) * t + 113.864154151050156) * t + 377.485237685302021) * t + 3209.37758913846947;
    const bot = (((t + 23.6012909523441209) * t + 244.024637934444173) * t + 1282.61652607737228) * t + 2844.23683343917062;
    return 1 - x * top / bot;
  } else if (ax < 4) {
    const top = (((((((2.15311535474403846e-8 * ax + 0.564188496988670089) * ax + 8.88314979438837594) * ax + 66.1191906371416295) * ax +
      298.635138197400131) * ax + 881.952221241769090) * ax + 1712.04761263407058) * ax + 2051.07837782607147) * ax + 1230.33935479799725;
    const bot = (((((((ax + 15.7449261107098347) * ax + 117.693950891312499) * ax + 537.181101862009858) * ax + 1621.38957456669019) * ax +
      3290.79923573345963) * ax + 4362.61909014324716) * ax + 3439.36767414372164) * ax + 1230.33935480374942;
    r = Math.exp(-ax * ax) * top / bot;
  } else {
    const z = 1 / (ax * ax);
    const top = ((((0.0163153871373020978 * z + 0.305326634961232344) * z + 0.360344899949804439) * z + 0.125781726111229246) * z + 0.0160837851487422766) * z + 6.58749161529837803e-4;
    const bot = ((((z + 2.56852019228982242) * z + 1.87295284992346725) * z + 0.527905102951428412) * z + 0.0605183413124413191) * z + 0.00233520497626869185;
    r = Math.exp(-ax * ax) / ax * (0.564189583547756287 - z * top / bot);
  }
  return x < 0 ? 2 - r : r;
}
export const Phi = z => 0.5 * erfc(-z / Math.SQRT2);

// numpy rounds half to even; the DEF tier code relies on it
function roundHalfEven(v) {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

// ---------------------------------------------------------------- position codes
// QB=0 RB=1 WR=2 TE=3 K=4 DEF=5 other=6
export function posCode(p) {
  if (typeof p === 'number') return p >= 0 && p <= 6 ? p : 6;
  const s = String(p || '').toUpperCase();
  return { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, PK: 4, DEF: 5, DST: 5, 'D/ST': 5 }[s] ?? 6;
}
const pdCode = c => (c < 0 || c > 6 || c === 6 ? 2 : c);   // pre-game model: "other" -> WR

function recWeights(rec) {
  const r = clip(rec, 0, 1);
  const w0 = clip(1 - 2 * r, 0, 1), w2 = clip(2 * r - 1, 0, 1);
  return [w0, 1 - w0 - w2, w2];
}

// ---------------------------------------------------------------- pre-game
function sdFun(name, th, m) {
  switch (name) {
    case 'const': return Math.exp(th[0]);
    case 'lin': return Math.max(Math.exp(th[0]) + th[1] * m, 0.3);
    case 'pow': return Math.exp(th[0]) * Math.pow(Math.max(m, 1e-3), th[1]);
    case 'sqrtlin': return Math.sqrt(Math.max(Math.exp(th[0]) + Math.exp(th[1]) * m, 0.09));
    case 'quad': return Math.sqrt(Math.max(Math.exp(th[0]) + th[1] * m + th[2] * m * m, 0.09));
    default: throw new Error('sd model ' + name);
  }
}
function meanFun(spec, m) {
  if (spec.choice === 'linear') return spec.intercept + spec.slope * m;
  if (spec.choice === 'proportional') return spec.prop * m;
  return m;
}
function playedPreset(m, code, preset) {
  const spec = P.pregame.positions[preset][POS[code]];
  const sdm = spec.sd;
  if (m < 1.0) {                                    // below 1 pt: mean = m (clipped at 0), SD tapers with sqrt(m)
    const frac = clip(m, 0, 1);
    return [frac, sdFun(sdm.model, sdm.theta, 1.0) * Math.sqrt(frac)];
  }
  const cap = sdm.m_cap == null ? Infinity : sdm.m_cap;
  return [meanFun(spec.mean, m), sdFun(sdm.model, sdm.theta, Math.min(m, cap))];
}
function played(m, pos, rec) {
  const code = pdCode(posCode(pos));
  const w = recWeights(rec);
  let mu = 0, v = 0;
  PRESETS.forEach(([preset], k) => {
    if (!(w[k] > 0)) return;
    const [a, s] = playedPreset(m, code, preset);
    mu += w[k] * a; v += w[k] * s * s;
  });
  return [mu, Math.sqrt(v), code];
}
export function pInactive(m, pos) {
  const I = P.pregame.inactive;
  const code = pdCode(posCode(pos));
  const e = I.m_edges;
  if (!(m >= e[0])) return 0;
  let b = 0;
  while (b + 1 < e.length && e[b + 1] <= m) b++;     // searchsorted(side='right') - 1
  const tab = I.p_dnp[POS[code]];
  return tab[Math.min(b, tab.length - 1)];
}
export function pregameMoments(m, pos, rec = 1.0, includeInactive = true) {
  const [mu, sd] = played(m, pos, rec);
  if (!includeInactive) return [mu, sd];
  const p0 = pInactive(m, pos);
  return [(1 - p0) * mu, Math.sqrt((1 - p0) * sd * sd + p0 * (1 - p0) * mu * mu)];
}
// correlation of two starters (pre-game residual table); relation: 'same' NFL team, 'opp' (opponents), else 0
export function pairCorr(posI, posJ, same, opp, rec) {
  if (!same && !opp) return 0;
  const ci = pdCode(posCode(posI)), cj = pdCode(posCode(posJ));
  const w = recWeights(rec);
  let rho = 0;
  PRESETS.forEach(([preset], k) => {
    if (!(w[k] > 0)) return;
    const C = P.pregame.corr[preset];
    rho += w[k] * (same ? C.same_team[ci][cj] : C.opp_team[ci][cj]);
  });
  return rho;
}

// ---------------------------------------------------------------- in-game
const DEF_TIERS = [[0, 0, 10], [1, 6, 7], [7, 13, 4], [14, 20, 1], [21, 27, 0], [28, 34, -1], [35, 999, -4]];
const F_FLOOR = 0.02;
const MEAN_BASE = ['fm', 'fm_1mf', 'fm_dxr', 'fm_rec'];
const MEAN_LIVE = MEAN_BASE.concat(['fm_lu', 'fm_s', 'fm_gone', 'fm_inj', 'fm_sh', 'fm_pace']);
const VAR_BASE = ['one', 'logf', '1mf', 'dxr', 'adxr', 'rec'];
const VAR_LIVE = VAR_BASE.concat(['lu', 'gone', 'inj', 's2', 'sh']);
const DEF_MEAN = ['fm_nt', 'dtier', 'f_dxnt', 'fm_s'];
const DEF_VAR = ['one', 'logf', '1mf', 'lvt'];

function tierPoints(pa) {
  const r = roundHalfEven(pa);
  for (const [lo, hi, w] of DEF_TIERS) if (r >= lo && r <= hi) return w;
  return 0;
}
function defTierMoments(pa, f, muPa, sPa, rmax = 80) {
  const p0 = fin(pa) ? pa : 0;
  const ff = Math.max(f, 1e-3);
  const w = new Array(rmax + 1);
  let tot = 0;
  for (let r = 0; r <= rmax; r++) {
    const z = (r - ff * muPa) / (sPa * Math.sqrt(ff));
    w[r] = Math.exp(-0.5 * z * z); tot += w[r];
  }
  let e = 0, e2 = 0;
  for (let r = 0; r <= rmax; r++) {
    const t = tierPoints(p0 + r), ww = w[r] / tot;
    e += ww * t; e2 += ww * t * t;
  }
  return [e, Math.max(e2 - e * e, 0)];
}
function sdOwn(m, code) {
  const name = code <= 5 ? POS[code] : 'WR';
  const p = P.ingame.sd0[name];
  return p.A * Math.pow(Math.max(m, 0.1), p.B);
}
function features(mRaw, fRaw, x, pc, rec, L) {
  const m = Math.max(mRaw, 0), f = clip(fRaw, 0, 1), g = 1 - f, fm = f * m;
  const get = k => (L && L[k] != null ? num(L[k]) : NaN);
  const dxr = clip((x - g * m) / (m + 2), -2, 4);
  const oppCum = get('opp_cum'), projOpp = get('proj_opp');
  let lu = Math.log((oppCum + 2) / (projOpp * g + 2));
  const luOk = fin(lu) && pc <= 3;
  lu = luOk ? clip(lu, -2, 2) : 0;
  const sdiff = get('sdiff'), sOk = fin(sdiff);
  const s = (sOk ? clip(sdiff / 14, -3, 3) : 0) * g;
  const ntp = get('n_team_plays'), streak = get('streak');
  const gone = streak >= 12 && ntp >= 15 && pc <= 3 ? 1 : 0;
  const injRaw = get('injured'); const inj = fin(injRaw) ? injRaw : 0;
  const sh10 = get('share10'), prior = get('prior_share'), shs = get('share_sofar');
  const ref = fin(prior) ? prior : shs;
  const sh = fin(sh10) && fin(ref) && ntp >= 10 && pc <= 3 ? clip(sh10 - ref, -1, 1) : 0;
  const own = get('own');
  const pace = fin(own) ? clip((own - 22 * g) / 10, -3, 3) : 0;
  const F = {
    fm, fm_1mf: fm * g, fm_dxr: fm * dxr, fm_rec: fm * rec, fm_lu: fm * lu, fm_s: fm * s, fm_gone: fm * gone, fm_inj: fm * inj,
    fm_sh: fm * sh, fm_pace: fm * pace, one: 1, logf: Math.log(Math.max(f, F_FLOOR)), '1mf': g, dxr, adxr: Math.abs(dxr), rec,
    lu, gone, inj, s2: s * s, sh, live_ok: luOk || sOk || fin(ntp) || fin(own),
    fm_nt: 0, dtier: 0, f_dxnt: 0, lvt: 0, def_ok: false,
  };
  if (pc === 5) {
    const pa = get('pa'), projPa = get('proj_pa');
    F.def_ok = fin(pa) || f >= 0.999;
    const muPa = fin(projPa) ? projPa : P.ingame.def.mu_pa;
    const [E, V] = defTierMoments(pa, f, muPa, P.ingame.def.s_pa);
    const [E1] = defTierMoments(0, 1, muPa, P.ingame.def.s_pa);
    const tierNow = fin(pa) ? tierPoints(pa) : 0;
    const mNt = m - (fin(projPa) ? tierPoints(projPa) : E1);
    const xNt = x - tierNow;
    F.fm_nt = f * mNt; F.dtier = E - tierNow; F.f_dxnt = f * clip(xNt - g * mNt, -10, 20); F.lvt = Math.log1p(V);
  }
  return F;
}
const lin = (F, names, coef) => names.reduce((s, k, i) => s + F[k] * coef[i], 0);

// mean and variance of a starter's remaining points given live state (level 'auto': live model where features exist)
export function remainingMoments(m, f, x, pos, rec = 1.0, live = null, level = 'auto') {
  const pc = clip(posCode(pos), 0, 6);
  const fc = clip(f, 0, 1);
  if (fc <= 0) return [0, 0];
  const F = features(m, f, x, pc, rec == null ? 1.0 : rec, live);
  const lv = Math.log(Math.max(sdOwn(m, pc), 0.3) ** 2);
  const name = pc <= 5 ? POS[pc] : 'WR';
  const M = P.ingame.model[name];
  let pm, mn, vn;
  if (name === 'DEF') {
    const use = level === 'live' ? true : level === 'base' ? false : F.def_ok;
    [pm, mn, vn] = use ? [M.def, DEF_MEAN, DEF_VAR] : [M.base, MEAN_BASE, VAR_BASE];
  } else {
    const use = level === 'live' ? true : level === 'base' ? false : (live ? F.live_ok : false);
    [pm, mn, vn] = use ? [M.live, MEAN_LIVE, VAR_LIVE] : [M.base, MEAN_BASE, VAR_BASE];
  }
  return [lin(F, mn, pm.mean), Math.exp(lv + lin(F, vn, pm.var))];
}

// ---------------------------------------------------------------- our model for one matchup
// starters: [{side 0|1, pos, m (pre-game projection, league scoring), x (points so far), f (share of his game left),
//   hasGame, kicked (his game has started), alive (false once ruled out), team, opp (NFL team ids), rec, live:{...}}]
// Returns P(side 0 wins) plus the projected final scores and SD.
export function oursMatchup(starters, knobs = P.knobs) {
  let D = 0, mean0 = 0, mean1 = 0;
  const sPre = [], sLive = [];
  for (const s of starters) {
    const sg = s.side === 0 ? 1 : -1;
    const hasg = !!s.hasGame;
    const preMask = hasg && !s.kicked;
    const liveMask = hasg && s.kicked && s.f > 0 && s.alive !== false;
    const x = hasg ? (s.x || 0) : 0;
    let meanPre = 0, sdPre = 0, muL = 0, varL = 0;
    if (preMask) [meanPre, sdPre] = pregameMoments(s.m, s.pos, s.rec, true);
    if (liveMask) {
      const meff = s.alive === false ? 0 : s.m;
      [muL, varL] = remainingMoments(meff, s.f, s.x || 0, s.pos, s.rec, s.live || {}, 'auto');
      varL = Math.max(varL, 0);
    }
    const tot = x + meanPre + muL;
    D += sg * tot;
    if (s.side === 0) mean0 += tot; else mean1 += tot;
    sPre.push(preMask ? sdPre : 0);
    sLive.push(liveMask ? Math.sqrt(varL) : 0);
  }
  const quad = sd => {
    let ind = 0, off = 0;
    for (let i = 0; i < starters.length; i++) {
      if (!sd[i]) continue;
      ind += sd[i] * sd[i];
      const a = starters[i];
      for (let j = 0; j < starters.length; j++) {
        if (j === i || !sd[j]) continue;
        const b = starters[j];
        const ta = a.hasGame ? a.team : -1, tb = b.hasGame ? b.team : -1, ob = b.hasGame ? b.opp : -2;
        const same = ta === tb && ta != null && ta >= 0;
        const opp = ta === ob && ta != null && ta >= 0;
        const rho = pairCorr(a.pos, b.pos, same, opp, a.rec);   // one rec per matchup
        const sgn = (a.side === 0 ? 1 : -1) * (b.side === 0 ? 1 : -1);
        off += rho * sgn * sd[i] * sd[j];
      }
    }
    return [ind, off];
  };
  const [viPre, voPre] = quad(sPre), [viLive, voLive] = quad(sLive);
  const V = knobs.k_pre * (viPre + knobs.lam_pre * voPre) + knobs.k_live * (viLive + knobs.lam_live * voLive);
  let p;
  if (V > 1e-9) p = Phi(D / Math.sqrt(Math.max(V, 0)));
  else p = D > 0 ? 1 : D < 0 ? 0 : 0.5;
  return { p: clip(p, 1e-4, 1 - 1e-4), mean: [mean0, mean1], sd: Math.sqrt(Math.max(V, 0)), D, parts: { viPre, voPre, viLive, voLive } };
}

// ---------------------------------------------------------------- the apps' own formulas
// ESPN web client: M = sum(x + f*m), C = sum(x + f*c) (c = served ceiling; 1.5*m if missing), U = C - M,
// sigma = sqrt((U_A^2 + U_B^2)/2); clipped to [1%, 99%] while any starter has game time left. OUT starters: x only.
export function espnMatchup(starters) {
  const M = [0, 0], C = [0, 0];
  let left = false;
  for (const s of starters) {
    const x = s.x || 0, f = s.hasGame ? clip(s.f, 0, 1) : 0;
    const rem = f * (s.m || 0);
    if (rem && !s.out) { M[s.side] += rem; C[s.side] += f * (s.c > 0 ? s.c : rem * 1.5); }
    M[s.side] += x; C[s.side] += x;
    if (f > 0) left = true;
  }
  const h = M[0] - M[1];
  const v = ((C[0] - M[0]) ** 2 + (C[1] - M[1]) ** 2) / 2;
  let p;
  if (v > 0) p = Phi(h / Math.sqrt(v));
  else p = h > 0 ? 1 : h < 0 ? 0 : 0.5;
  if (left) p = clip(p, 0.01, 0.99);
  return { p, mean: M };
}
// Sleeper web client: per-player live projection blends toward the current pace; team variance (M-X)^2/(1+10(1-X/M)).
export function sleeperLiveProj(x, m, f) {
  const o = clip(f, 0, 1);
  if (o <= 0) return x;
  if (o >= 1) return m;
  const minLeft = 60 * o, elapsed = 60 - minLeft;
  const s = x + x / (elapsed || 1) * minLeft * o;
  const m2 = Math.max(s, x), h = Math.max(m, x);
  return h + (1 - o) * (m2 - h);
}
export function sleeperMatchup(starters) {
  const X = [0, 0], M = [0, 0];
  for (const s of starters) {
    const x = s.x || 0, f = s.hasGame ? s.f : 0;
    const pr = s.hasGame ? sleeperLiveProj(x, s.m || 0, f) : x;
    X[s.side] += x; M[s.side] += pr || x;
  }
  const varOf = (x, m) => {
    if (!(m > 0)) return 0.1;
    const v = (x - m) ** 2 / (1 + 10 * (1 - x / m));
    return v > 0 && Number.isFinite(v) ? v : 0.1;
  };
  const decided = X[0].toFixed(2) === M[0].toFixed(2) && X[1].toFixed(2) === M[1].toFixed(2);
  if (decided) return { p: X[0] > X[1] ? 1 : X[0] < X[1] ? 0 : 0.5, mean: M };
  const p = Phi((M[0] - M[1]) / Math.sqrt(varOf(X[0], M[0]) + varOf(X[1], M[1])));
  return { p: clip(p, 0.01, 0.99), mean: M };
}
export const KNOBS = P.knobs;
export const MODEL_SOURCE = P.source;
