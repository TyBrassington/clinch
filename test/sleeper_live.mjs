// Live check of the Sleeper path against the public API: node test/sleeper_live.mjs <leagueId> [week]
import { sleeperUrls, indexRows, parseSleeperLeague } from '../lib/sleeper.js';
import { parseScoreboard, scoreboardUrl } from '../lib/nfl.js';
import { computeLeague } from '../lib/compute.js';
const [leagueId, weekArg] = process.argv.slice(2);
if (!leagueId) { console.log('usage: node test/sleeper_live.mjs <sleeperLeagueId> [week]'); process.exit(0); }
const H = { headers: { 'User-Agent': 'clinch-test/1.0' } };
const get = async u => { const r = await fetch(u, H); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); };
const state = await get('https://api.sleeper.app/v1/state/nfl');
const league = await get(`https://api.sleeper.app/v1/league/${leagueId}`);
const season = Number(league.season), week = Number(weekArg || state.display_week || state.week);
const U = sleeperUrls(leagueId, season, week);
const [users, rosters, matchups, proj, stats, sbRaw] = await Promise.all([get(U.users), get(U.rosters), get(U.matchups), get(U.proj), get(U.stats), get(scoreboardUrl(season, week))]);
const lg = parseSleeperLeague({ league, users, rosters, matchups, proj: indexRows(proj), stats: indexRows(stats), week });
const sb = parseScoreboard(sbRaw);
const { results } = computeLeague(lg, sb);
console.log(`${lg.name} ${season} week ${week}: rec ${lg.rec}, ${results.length} matchups, ${Object.keys(sb.teams).length} NFL teams on the scoreboard`);
let unmatched = 0;
for (const mu of lg.matchups) for (const s of mu.a.starters.concat(mu.b.starters)) if (!s.nflTeam) unmatched++;
for (const r of results) {
  const d = Math.abs((r.a.points ?? 0) - r.a.pointsModel) + Math.abs((r.b.points ?? 0) - r.b.pointsModel);
  console.log(`  ${r.a.name.padEnd(22).slice(0, 22)} ${String(r.a.points).padStart(7)} (proj ${r.a.projected.toFixed(1)})  vs  ${r.b.name.padEnd(22).slice(0, 22)} ${String(r.b.points).padStart(7)} (proj ${r.b.projected.toFixed(1)}) | ours ${(100 * r.pOurs).toFixed(1).padStart(5)}%  Sleeper formula ${(100 * r.pApp).toFixed(1).padStart(5)}%  played ${(100 * r.sharePlayed).toFixed(0)}%${d > 0.05 ? '  [points differ by ' + d.toFixed(2) + ']' : ''}`);
}
console.log(`starters without an NFL team: ${unmatched}`);
