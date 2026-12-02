// Live NFL game state from ESPN's public scoreboard (no login). One request covers every game of the week.
// For each NFL team: game state, share of the game left (f), its score, the opponent and the opponent's score.
const SB = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';

// ESPN team ids (same ids as ESPN fantasy proTeamId) <-> abbreviations used by Sleeper
export const ESPN_TEAM = { 1: 'ATL', 2: 'BUF', 3: 'CHI', 4: 'CIN', 5: 'CLE', 6: 'DAL', 7: 'DEN', 8: 'DET', 9: 'GB', 10: 'TEN',
  11: 'IND', 12: 'KC', 13: 'LV', 14: 'LAR', 15: 'MIA', 16: 'MIN', 17: 'NE', 18: 'NO', 19: 'NYG', 20: 'NYJ', 21: 'PHI', 22: 'ARI',
  23: 'PIT', 24: 'LAC', 25: 'SF', 26: 'SEA', 27: 'TB', 28: 'WAS', 29: 'CAR', 30: 'JAX', 33: 'BAL', 34: 'HOU' };
const ABBR_TO_ID = Object.fromEntries(Object.entries(ESPN_TEAM).map(([id, a]) => [a, Number(id)]));
const ALIAS = { WSH: 'WAS', LA: 'LAR', JAC: 'JAX', OAK: 'LV', SD: 'LAC', STL: 'LAR' };
export const teamIdFromAbbr = a => ABBR_TO_ID[ALIAS[String(a || '').toUpperCase()] || String(a || '').toUpperCase()] ?? null;

export function scoreboardUrl(season, week) {
  return season && week ? `${SB}?seasontype=2&week=${week}&dates=${season}` : SB;
}

// share of a game still to play, matching the backtest's definition (60-minute game; overtime counts as nearly over)
export function shareLeft(state, period, clockSec) {
  if (state === 'pre') return 1;
  if (state === 'post') return 0;
  const clock = Math.max(0, Number(clockSec) || 0);
  if (period >= 5) return Math.min(clock, 600) / 3600;
  return Math.min(1, Math.max(0, ((4 - period) * 900 + Math.min(clock, 900)) / 3600));
}

export function parseScoreboard(sb) {
  const teams = {};
  for (const ev of sb.events || []) {
    const c = (ev.competitions || [])[0];
    if (!c) continue;
    const st = (c.status || ev.status || {});
    const state = (st.type && st.type.state) || 'pre';
    const f = shareLeft(state, st.period || 0, st.clock);
    const comps = c.competitors || [];
    if (comps.length !== 2) continue;
    const ids = comps.map(t => Number(t.team && t.team.id));
    comps.forEach((t, i) => {
      const o = comps[1 - i];
      teams[ids[i]] = { id: ids[i], abbr: ESPN_TEAM[ids[i]] || (t.team && t.team.abbreviation), state, f, period: st.period || 0,
        clock: (st.displayClock || ''), detail: (st.type && st.type.shortDetail) || '', score: Number(t.score) || 0,
        oppScore: Number(o.score) || 0, opp: ids[1 - i], kickoff: ev.date };
    });
  }
  return { week: sb.week && sb.week.number, season: sb.season && sb.season.year, teams };
}
