// League + live NFL state -> win probabilities per matchup: our model (backtested) and the app's own formula.
import { oursMatchup, espnMatchup, sleeperMatchup, posCode } from './model.js';
import { teamIdFromAbbr } from './nfl.js';

// frozen: { playerKey: projection } captured before each player's kickoff (projections can change in-game).
// Returns { results, frozen } where frozen has new entries added for players not yet kicked off.
export function computeLeague(league, sb, frozen = {}) {
  const fz = { ...frozen };
  const teamOf = s => {
    const id = league.platform === 'espn' ? Number(s.nflTeam) : teamIdFromAbbr(s.nflTeam);
    return id != null ? sb.teams[id] || null : null;
  };
  const build = (side, k) => side.starters.map(s => {
    const t = teamOf(s);
    const hasGame = !!t, kicked = !!t && t.state !== 'pre';
    const key = `${s.id}`;
    let m = s.m;
    if (!kicked) fz[key] = s.m; else if (fz[key] != null) m = fz[key];
    const f = t ? t.f : 0;
    const live = kicked ? {
      opp_cum: s.oppCum == null ? 0 : s.oppCum, proj_opp: s.projOpp == null ? null : s.projOpp,
      sdiff: t.score - t.oppScore, own: t.score,
      pa: posCode(s.pos) === 5 ? (s.pa != null ? s.pa : t.oppScore) : null, proj_pa: s.projPa,
    } : { proj_opp: s.projOpp, proj_pa: s.projPa };
    return { side: k, pos: posCode(s.pos), name: s.name, m, c: s.c || 0, x: s.x || 0, f, hasGame, kicked,
      alive: !(kicked && s.out), out: !!s.out, team: t ? t.id : -1, opp: t ? t.opp : -2, rec: league.rec, live,
      state: t ? t.state : 'bye' };
  });
  // fixed points (home bonus, adjustments, earlier weeks of a two-week round) enter as a finished pseudo-starter
  const fixed = (side, k) => (side.bonus ? [{ side: k, pos: 6, m: 0, c: 0, x: side.bonus, f: 0, hasGame: true, kicked: true, alive: true,
    out: false, team: -1, opp: -2, rec: league.rec, live: {}, state: 'post', fixed: true, name: 'bonus' }] : []);
  const results = league.matchups.map(mu => {
    const st = build(mu.a, 0).concat(fixed(mu.a, 0), build(mu.b, 1), fixed(mu.b, 1));
    const ours = oursMatchup(st);
    const app = league.platform === 'espn' ? espnMatchup(st) : sleeperMatchup(st);
    const withGame = st.filter(s => s.hasGame && !s.fixed);
    const share = withGame.length ? withGame.reduce((a, s) => a + (1 - s.f), 0) / withGame.length : 0;
    const pts = k => st.filter(s => s.side === k).reduce((a, s) => a + s.x, 0);
    const left = k => st.filter(s => s.side === k && s.hasGame && !s.fixed && s.f > 0 && s.alive).length;
    const sideOut = (side, k) => ({ teamId: side.teamId, name: side.name,
      points: (league.platform === 'espn' ? side.espnPoints : side.sleeperPoints) ?? pts(k), pointsModel: pts(k),
      projected: ours.mean[k], playersLeft: left(k),
      bonus: side.bonus || 0, starters: st.filter(s => s.side === k && !s.fixed).map(s => ({ name: s.name, pos: s.pos, x: s.x, m: s.m, state: s.state, f: s.f, out: s.out })) });
    // per-team moments and their covariance (same model), for the playoff simulation
    const one = k => { const s = st.filter(x => x.side === k).map(x => ({ ...x, side: 0 })); return s.length ? oursMatchup(s).sd ** 2 : 0; };
    const va = one(0), vb = one(1);
    const mom = { ma: ours.mean[0], mb: ours.mean[1], va, vb, c: (va + vb - ours.sd ** 2) / 2, final: left(0) === 0 && left(1) === 0 };
    return { id: mu.id, a: sideOut(mu.a, 0), b: sideOut(mu.b, 1), pOurs: ours.p, pApp: app.p, sd: ours.sd, sharePlayed: share, mom,
      mine: league.myTeamId != null && (mu.a.teamId === league.myTeamId || mu.b.teamId === league.myTeamId) };
  });
  return { results, frozen: fz };
}
