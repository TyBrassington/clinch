// ESPN adapter + compute on saved payloads from a public ESPN league (no login needed): week 12 saved after all its
// games were final and week 13 saved before kickoff, with ESPN's public scoreboard for both weeks. The payloads are not
// part of this repo. Save them into one folder as lg_12.json, lg_13.json (lib/espn.js espnLeagueUrl(leagueId, season, week))
// and sb12.json, sb13.json (lib/nfl.js scoreboardUrl(season, week)), then run: node test/espn_adapter.test.mjs <folder>
import { readFileSync, existsSync } from 'node:fs';
import { parseEspnLeague } from '../lib/espn.js';
import { parseScoreboard } from '../lib/nfl.js';
import { computeLeague } from '../lib/compute.js';
import { seasonFromEspn, espnProjMap, nflWeek } from '../lib/season.js';
import { prepare, simulate, scenarios, seedOrder } from '../lib/playoffs.js';
import P from '../lib/params.js';
const dir = process.argv[2];
if (!dir || !existsSync(dir)) { console.log('SKIP: needs saved payloads. usage: node test/espn_adapter.test.mjs <dir with lg_12.json lg_13.json sb12.json sb13.json>'); process.exit(0); }
let fails = 0;
for (const w of [12, 13]) {
  const lg = parseEspnLeague(JSON.parse(readFileSync(`${dir}/lg_${w}.json`, 'utf8')));
  const sb = parseScoreboard(JSON.parse(readFileSync(`${dir}/sb${w}.json`, 'utf8')));
  const { results } = computeLeague(lg, sb);
  console.log(`week ${w}: ${lg.name}, rec ${lg.rec}, ${lg.matchups.length} matchups, scoreboard teams ${Object.keys(sb.teams).length}`);
  for (const r of results) {
    const raw = JSON.parse(readFileSync(`${dir}/lg_${w}.json`, 'utf8')).schedule.find(m => m.id === r.id);
    if (!raw.home.rosterForCurrentScoringPeriod) { fails++; console.log('   matchup has no roster for this week'); continue; }
    console.log(`  ${r.a.name} ${r.a.points ?? '-'} vs ${r.b.name} ${r.b.points ?? '-'} | projected ${r.a.projected.toFixed(1)}-${r.b.projected.toFixed(1)} | ours ${(100 * r.pOurs).toFixed(1)}% | ESPN formula ${(100 * r.pApp).toFixed(1)}% | ESPN API winProbability ${raw.home.winProbability}`);
    if (w === 12 && raw.home.winProbability != null && Math.round(r.pApp) !== raw.home.winProbability) { fails++; console.log('   ESPN replica disagrees with the decided result'); }
    if (w === 12 && Math.abs(r.a.pointsModel - raw.home.totalPointsLive) > 0.05) { fails++; console.log('   starter points do not add up to ESPN total', r.a.pointsModel, raw.home.totalPointsLive); }
    if (w === 13) {
      const espnProj = raw.home.rosterForCurrentScoringPeriod.entries.filter(e => ![20, 21].includes(e.lineupSlotId))
        .reduce((a, e) => a + ((e.playerPoolEntry.player.stats.find(s => s.statSourceId === 1 && s.scoringPeriodId === 13) || {}).appliedTotal || 0), 0);
      console.log(`    sum of ESPN starter projections (side A) ${espnProj.toFixed(2)}`);
    }
  }
}
// playoff path. The test league has no playoffs (playoffTeamCount 0), so pretend 2 teams make it and the regular
// season ends in period 14. In the week-12 payload ESPN's own records cover weeks 1-11, so the adapter's standings
// must match them exactly; in the week-13 payload week 12 is played but not yet processed by ESPN.
{
  const d0 = JSON.parse(readFileSync(`${dir}/lg_12.json`, 'utf8'));
  d0.settings.scheduleSettings.playoffTeamCount = 2;
  const lg0 = parseEspnLeague(d0);
  const sb0 = parseScoreboard(JSON.parse(readFileSync(`${dir}/sb12.json`, 'utf8')));
  const se0 = seasonFromEspn({ d: d0, prev: {}, period: lg0.matchupPeriod, scoringPeriod: lg0.week, rec: lg0.rec, nflNow: nflWeek(sb0), nflFuture: {}, results: computeLeague(lg0, sb0).results });
  const S0 = prepare(se0, P.playoffs);
  for (const t of d0.teams) {
    const i = S0.ix.get(String(t.id)), r = t.record.overall;
    const same = S0.base.W[i] === r.wins && S0.base.G[i] === r.wins + r.losses + r.ties && Math.abs(S0.base.PF[i] - r.pointsFor) < 0.05;
    console.log(`  wk12 payload ${t.name}: adapter ${S0.base.W[i]}-${S0.base.G[i] - S0.base.W[i]} PF ${S0.base.PF[i].toFixed(2)} | ESPN ${r.wins}-${r.losses} PF ${r.pointsFor.toFixed(2)}${same ? '' : '  MISMATCH'}`);
    if (!same) fails++;
  }
  // our seeding of the current standings vs ESPN's own playoffSeed
  const ord = seedOrder(S0, S0.base, () => 0.5).order.map(i => S0.ids[i]);
  const espn = d0.teams.slice().sort((x, y) => x.playoffSeed - y.playoffSeed).map(t => t.id);
  console.log(`  seeds: ours ${ord.join(',')} | ESPN ${espn.join(',')}`);
  if (ord.join() !== espn.join()) { fails++; console.log('   seeding differs from ESPN'); }
}
{
  const d = JSON.parse(readFileSync(`${dir}/lg_13.json`, 'utf8'));
  const d12 = JSON.parse(readFileSync(`${dir}/lg_12.json`, 'utf8'));
  d.settings.scheduleSettings.playoffTeamCount = 2;
  d.settings.scheduleSettings.matchupPeriodCount = 14;
  const lg = parseEspnLeague(d);
  const sb = parseScoreboard(JSON.parse(readFileSync(`${dir}/sb13.json`, 'utf8')));
  const { results } = computeLeague(lg, sb);
  const se = seasonFromEspn({ d, prev: espnProjMap(d12, 12), period: lg.matchupPeriod, scoringPeriod: lg.week, rec: lg.rec,
    nflNow: nflWeek(sb), nflFuture: { 14: nflWeek(sb) }, results });
  const S = prepare(se, P.playoffs);
  let ok = true;
  for (const t of d.teams) {
    const i = S.ix.get(String(t.id)), r = t.record.overall;
    const mine = `${S.base.W[i]}-${S.base.G[i] - S.base.W[i]} PF ${S.base.PF[i].toFixed(2)}`, espn = `${r.wins}-${r.losses} PF ${r.pointsFor.toFixed(2)}`;
    console.log(`  ${t.name}: adapter ${mine} | ESPN ${espn} | div ${t.divisionId} seed ${t.playoffSeed}`);
    if (S.base.G[i] !== 12) ok = false;
  }
  const sim = simulate(S, { n: 4000 });
  console.log(`  rosters: ${Object.values(se.rosters).map(r => r.length).join(',')} players; slots ${se.slots.join(',')}; tiebreak ${se.rules.tiebreak.join('>')}; divisions ${S.nDiv}`);
  sim.teams.forEach((t, i) => { const sc = scenarios(S, i, 2); console.log(`  ${se.teams[i].name}: playoffs ${(100 * t.pPlayoff).toFixed(1)}%${sc && sc.clinched ? ' clinched' : sc && sc.eliminated ? ' eliminated' : ''}`); });
  if (!ok) { fails++; console.log('   week 12 not counted'); }
  if (Math.abs(sim.teams.reduce((a, t) => a + t.pPlayoff, 0) - 2) > 1e-9) { fails++; console.log('   playoff odds do not sum to 2'); }
}
if (fails) { console.log(`FAIL ${fails}`); process.exit(1); }
console.log('PASS');
