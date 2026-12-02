// Sleeper-compatible fantasy scoring for one player's stats (port of the research code's scorer).
// Used to score Sleeper's per-stat projections with a league's own scoring_settings.
const TIERS = {
  pts_allow_0: ['pts_allow', 0, 0], pts_allow_1_6: ['pts_allow', 1, 6], pts_allow_7_13: ['pts_allow', 7, 13],
  pts_allow_14_20: ['pts_allow', 14, 20], pts_allow_21_27: ['pts_allow', 21, 27], pts_allow_28_34: ['pts_allow', 28, 34],
  pts_allow_35p: ['pts_allow', 35, null],
  yds_allow_0_100: ['yds_allow', -Infinity, 99], yds_allow_100_199: ['yds_allow', 100, 199], yds_allow_200_299: ['yds_allow', 200, 299],
  yds_allow_300_349: ['yds_allow', 300, 349], yds_allow_350_399: ['yds_allow', 350, 399], yds_allow_400_449: ['yds_allow', 400, 449],
  yds_allow_450_499: ['yds_allow', 450, 499], yds_allow_500_549: ['yds_allow', 500, 549], yds_allow_550p: ['yds_allow', 550, null],
};
const THRESH = {
  bonus_pass_yd_300: [['pass_yd'], 300, 400], bonus_pass_yd_400: [['pass_yd'], 400, Infinity],
  bonus_pass_cmp_25: [['pass_cmp'], 25, Infinity], bonus_rush_yd_100: [['rush_yd'], 100, 200],
  bonus_rush_yd_200: [['rush_yd'], 200, Infinity], bonus_rec_yd_100: [['rec_yd'], 100, 200],
  bonus_rec_yd_200: [['rec_yd'], 200, Infinity], bonus_rush_rec_yd_100: [['rush_yd', 'rec_yd'], 100, 200],
  bonus_rush_rec_yd_200: [['rush_yd', 'rec_yd'], 200, Infinity], bonus_rush_att_20: [['rush_att'], 20, Infinity],
};
const POS_UNIT = {
  bonus_rec_qb: ['QB', ['rec']], bonus_rec_rb: ['RB', ['rec']], bonus_rec_wr: ['WR', ['rec']], bonus_rec_te: ['TE', ['rec']],
  bonus_fd_qb: ['QB', ['pass_fd', 'rush_fd', 'rec_fd']], bonus_fd_rb: ['RB', ['rush_fd', 'rec_fd']],
  bonus_fd_wr: ['WR', ['rush_fd', 'rec_fd']], bonus_fd_te: ['TE', ['rush_fd', 'rec_fd']],
};
const UNPOPULATED = new Set(['kr_td', 'pr_td', 'def_kr_td', 'def_pr_td']);

const isNum = v => typeof v === 'number' || typeof v === 'boolean' || v === null;

export function score(stats, settings, position = null) {
  const cols = {};
  for (const [k, v] of Object.entries(stats || {})) if (isNum(v)) cols[k] = v === null ? NaN : Number(v);
  const has = k => Object.prototype.hasOwnProperty.call(cols, k);
  const get0 = k => (has(k) && Number.isFinite(cols[k]) ? cols[k] : 0);
  const pos = position == null ? null : String(position).toUpperCase();
  let total = 0;
  for (const [key, wv] of Object.entries(settings || {})) {
    const w = Number(wv);
    if (!Number.isFinite(w) || w === 0 || UNPOPULATED.has(key)) continue;
    if (TIERS[key]) {
      const [rawC, lo, hi] = TIERS[key];
      if (has(rawC)) {
        const raw = cols[rawC];
        let ok = Number.isFinite(raw);
        if (pos !== null) ok = ok && (pos === 'DEF' || pos === '');
        const r = Math.floor((Number.isFinite(raw) ? raw : -1e9) + 1e-6);
        let ind = ok && r >= lo && (hi === null || r <= hi) ? 1 : 0;
        if (has(key) && !ok) ind = get0(key);
        total += w * ind;
      } else if (has(key)) total += w * get0(key);
      continue;
    }
    if (THRESH[key]) {
      const [srcs, lo, hi] = THRESH[key];
      if (srcs.every(s => !has(s))) { total += w * get0(key); continue; }
      const s = srcs.reduce((a, c) => a + get0(c), 0);
      total += w * (s >= lo - 1e-9 && s < hi - 1e-9 ? 1 : 0);
      continue;
    }
    if (POS_UNIT[key]) {
      const [p, srcs] = POS_UNIT[key];
      if (srcs.every(s => !has(s)) || pos === null) { total += w * get0(key); continue; }
      total += w * srcs.reduce((a, c) => a + get0(c), 0) * (pos === p ? 1 : 0);
      continue;
    }
    if (has(key)) total += w * (Number.isFinite(cols[key]) ? cols[key] : 0);
  }
  return total;
}
