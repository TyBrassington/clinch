// League data -> playoff-engine input for lib/playoffs.js (current.games carries the live matchup moments from
// computeLeague). NFL teams are keyed by ESPN team id on both platforms.
import { TIEBREAKS } from './playoffs.js';
import { score } from './scoring.js';
import { teamIdFromAbbr } from './nfl.js';

export const nByes = n => (n > 1 ? 2 ** Math.ceil(Math.log2(n)) - n : 0);

// current-week games from computeLeague results
function currentGames(results) {
  return results.map(r => ({ a: r.a.teamId, b: r.b.teamId, ma: r.mom.ma, mb: r.mom.mb, va: r.mom.va, vb: r.mom.vb, c: r.mom.c,
    final: r.mom.final }));
}

// scoreboard for week u -> { espnTeamId: oppId }
export function nflWeek(sb) {
  const out = {};
  for (const t of Object.values(sb.teams || {})) out[t.id] = t.opp;
  return out;
}

const SLEEPER_SLOTS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'FLEX', 'WRRB_FLEX', 'REC_FLEX', 'SUPER_FLEX']);

// Sleeper. weeks: { wk: matchups[] } for every regular-season week up to lastRegWeek (future weeks carry the schedule).
// projNow / projPrev: indexRows() output for this week / last week. nflNow: this week's scoreboard teams.
export function seasonFromSleeper({ league, rosters, teamNames, week, weeks, projNow, projPrev, nflNow, nflFuture, results }) {
  const s = league.settings || {};
  const first = Number(s.start_week) || 1;
  const R = (Number(s.playoff_week_start) || 15) - 1;
  const nPlayoff = Number(s.playoff_teams) || 0;
  if (!nPlayoff || week > R) return null;
  const teams = rosters.map(r => ({ id: r.roster_id, name: teamNames[r.roster_id] || `Team ${r.roster_id}`,
    div: Number(s.divisions) >= 2 ? (r.settings && r.settings.division) ?? null : null }));
  const weekScores = {}, games = [];
  for (let wk = first; wk <= R; wk++) {
    const ms = weeks[wk] || [];
    const by = {};
    for (const m of ms) if (m.matchup_id != null) (by[m.matchup_id] ||= []).push(m.roster_id);
    for (const g of Object.values(by)) if (g.length === 2) games.push({ week: wk, a: g[0], b: g[1] });
    if (wk < week) { weekScores[wk] = {}; for (const m of ms) weekScores[wk][m.roster_id] = Number(m.custom_points ?? m.points) || 0; }
  }
  const ss = league.scoring_settings || {};
  const rate = id => {
    const now = projNow[id], prev = projPrev[id];
    const team = teamIdFromAbbr((now && now.team) || (prev && prev.team) || (/^[A-Z]{2,3}$/.test(id) ? id : null));
    const pos = (now && now.pos) || (prev && prev.pos) || (/^[A-Z]{2,3}$/.test(id) ? 'DEF' : null);
    const src = team != null && nflNow[team] != null ? now : prev;
    return { pid: id, pos, nfl: team, m: src && src.stats ? score(src.stats, ss, pos) : 0 };
  };
  const rostersOut = {};
  for (const r of rosters) rostersOut[r.roster_id] = (r.players || []).map(rate).filter(p => ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].includes(p.pos));
  return { platform: 'sleeper', week, firstWeek: first, lastRegWeek: R, rec: Number(ss.rec) || 0, teams,
    rules: { nPlayoff, nBye: nByes(nPlayoff), median: s.league_average_match === 1, divWinnersFirst: Number(s.divisions) >= 2,
      tiebreak: TIEBREAKS.sleeper },
    weekScores, games, current: { week, games: currentGames(results) }, rosters: rostersOut,
    slots: (league.roster_positions || []).filter(p => SLEEPER_SLOTS.has(p)), nfl: nflFuture };
}

const ESPN_POS = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'DEF' };
const ESPN_SLOT = { 0: 'QB', 2: 'RB', 4: 'WR', 6: 'TE', 16: 'DEF', 17: 'K', 23: 'FLEX', 7: 'SUPER_FLEX', 3: 'WRRB_FLEX', 5: 'REC_FLEX' };

// { playerId: {m, pos, nfl, slot, team} }: every rostered player's projection for scoring period sp
export function espnProjMap(payload, sp) {
  const out = {};
  for (const m of (payload && payload.schedule) || []) for (const side of [m.home, m.away]) {
    for (const e of ((side && side.rosterForCurrentScoringPeriod) || {}).entries || []) {
      const pl = (e.playerPoolEntry || {}).player || {};
      const pr = (pl.stats || []).find(x => x.statSourceId === 1 && x.scoringPeriodId === sp && x.statSplitTypeId === 1);
      out[pl.id] = { m: pr ? Number(pr.appliedTotal) || 0 : 0, pos: ESPN_POS[pl.defaultPositionId], nfl: pl.proTeamId || null, slot: e.lineupSlotId, team: side.teamId };
    }
  }
  return out;
}

// ESPN. d: league payload for the current scoring period; prev: espnProjMap of the previous scoring period (for
// players on bye this week). Engine weeks are ESPN matchup periods.
export function seasonFromEspn({ d, prev = {}, period, scoringPeriod, rec, nflNow, nflFuture, results }) {
  const set = d.settings || {}, sch = set.scheduleSettings || {};
  const R = Number(sch.matchupPeriodCount) || 14;
  const nPlayoff = Number(sch.playoffTeamCount) || 0;
  if (!nPlayoff || period > R) return null;
  const divs = (sch.divisions || []).length;
  const teams = (d.teams || []).map(t => ({ id: t.id, name: t.name || `${t.location || ''} ${t.nickname || ''}`.trim() || `Team ${t.id}`,
    div: divs >= 2 ? t.divisionId ?? null : null }));
  // a finished period's total; ESPN finalizes overnight, and until then totalPoints is not filled in, so rebuild it
  // from the per-week points (+ adjustment + home bonus) the same way its own client does
  const ss = set.scoringSettings || {};
  const total = (side, home, m) => {
    if (m.winner && m.winner !== 'UNDECIDED') return Number(side.totalPoints) || 0;
    const raw = Object.values(side.pointsByScoringPeriod || {}).reduce((x, v) => x + (Number(v) || 0), 0);
    return raw + (Number(side.adjustment) || 0) + (home ? Number(ss.homeTeamBonus) || 0 : 0);
  };
  const weekScores = {}, games = [];
  for (const m of d.schedule || []) {
    const p = m.matchupPeriodId;
    if (!(p <= R) || !m.home || !m.away) continue;
    games.push({ week: p, a: m.home.teamId, b: m.away.teamId });
    if (p < period) {
      weekScores[p] ||= {};
      weekScores[p][m.home.teamId] = total(m.home, true, m);
      weekScores[p][m.away.teamId] = total(m.away, false, m);
    }
  }
  const now = espnProjMap(d, scoringPeriod);
  const rosters = {};
  for (const [pid, p] of Object.entries(now)) {
    if (!p.pos) continue;
    const m = p.nfl != null && nflNow[p.nfl] != null ? p.m : (prev[pid] ? prev[pid].m : 0);
    (rosters[p.team] ||= []).push({ pid, pos: p.pos, nfl: p.nfl, m });
  }
  const slots = [];
  for (const [id, k] of Object.entries((set.rosterSettings || {}).lineupSlotCounts || {})) if (ESPN_SLOT[id]) for (let j = 0; j < k; j++) slots.push(ESPN_SLOT[id]);
  return { platform: 'espn', week: period, firstWeek: 1, lastRegWeek: R, rec: rec || 0, teams,
    rules: { nPlayoff, nBye: nByes(nPlayoff), median: false, divWinnersFirst: divs >= 2,
      tiebreak: TIEBREAKS[sch.playoffSeedingRule] || TIEBREAKS.TOTAL_POINTS_SCORED },
    weekScores, games, current: { week: period, games: currentGames(results) }, rosters, slots, nfl: nflFuture };
}
