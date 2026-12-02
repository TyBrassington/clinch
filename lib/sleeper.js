// Sleeper league -> normalized matchups. Sleeper's API is public (no login needed).
import { score } from './scoring.js';

const API = 'https://api.sleeper.app';
const POSQ = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map(p => `position[]=${p}`).join('&');
export const sleeperUrls = (leagueId, season, week) => ({
  state: `${API}/v1/state/nfl`,
  league: `${API}/v1/league/${leagueId}`,
  users: `${API}/v1/league/${leagueId}/users`,
  rosters: `${API}/v1/league/${leagueId}/rosters`,
  matchups: `${API}/v1/league/${leagueId}/matchups/${week}`,
  proj: `${API}/projections/nfl/${season}/${week}?season_type=regular&${POSQ}`,
  stats: `${API}/stats/nfl/${season}/${week}?season_type=regular&${POSQ}`,
});

// projections/stats arrays -> { playerId: {stats, pos, team, name} }
export function indexRows(rows) {
  const out = {};
  for (const r of rows || []) {
    const p = r.player || {};
    out[String(r.player_id)] = { stats: r.stats || {}, pos: p.position || (r.player_id && /^[A-Z]{2,3}$/.test(r.player_id) ? 'DEF' : null),
      team: r.team || p.team || null, name: p.first_name ? `${p.first_name} ${p.last_name}` : null };
  }
  return out;
}

export function parseSleeperLeague({ league, users, rosters, matchups, proj, stats, week, myRosterId = null }) {
  const settings = league.scoring_settings || {};
  const rec = Number(settings.rec) || 0;
  const owner = {};
  for (const u of users || []) owner[u.user_id] = (u.metadata && u.metadata.team_name) || u.display_name || 'Team';
  const teams = {};
  for (const r of rosters || []) teams[r.roster_id] = { id: r.roster_id, name: owner[r.owner_id] || `Team ${r.roster_id}`, owner: r.owner_id };
  const P = proj || {}, S = stats || {};
  const groups = {};
  for (const m of matchups || []) if (m.matchup_id != null) (groups[m.matchup_id] ||= []).push(m);
  const side = m => ({
    teamId: m.roster_id, name: (teams[m.roster_id] || {}).name || `Team ${m.roster_id}`, sleeperPoints: m.custom_points ?? m.points ?? null,
    starters: (m.starters || []).filter(id => id && id !== '0').map(id => {
      const pr = P[id] || {}, st = S[id] || {}, ps = st.stats || {};
      const pos = pr.pos || st.pos || (/^[A-Z]{2,3}$/.test(id) ? 'DEF' : 'other');
      const team = pr.team || st.team || (pos === 'DEF' ? id : null);
      const live = st.stats != null;
      return { id, name: pr.name || st.name || (pos === 'DEF' ? `${id} D/ST` : `Player ${id}`), pos, nflTeam: team,
        m: pr.stats ? score(pr.stats, settings, pos) : 0, x: Number((m.players_points || {})[id]) || 0, out: false,
        oppCum: live ? ['pass_att', 'pass_sack', 'rush_att', 'rec_tgt'].reduce((a, k) => a + (Number(ps[k]) || 0), 0) : null,
        projOpp: pr.stats ? ['pass_att', 'rush_att', 'rec_tgt'].reduce((a, k) => a + (Number(pr.stats[k]) || 0), 0) : null,
        pa: pos === 'DEF' && live && ps.pts_allow != null ? Number(ps.pts_allow) : null,
        projPa: pos === 'DEF' && pr.stats && pr.stats.pts_allow != null ? Number(pr.stats.pts_allow) : null };
    }),
  });
  const ms = Object.entries(groups).filter(([, g]) => g.length === 2)
    .map(([id, g]) => { g.sort((x, y) => x.roster_id - y.roster_id); return { id: Number(id), a: side(g[0]), b: side(g[1]) }; });
  return { platform: 'sleeper', leagueId: String(league.league_id), season: Number(league.season), week, name: league.name || 'Sleeper league',
    rec, teams, myTeamId: myRosterId, matchups: ms };
}
