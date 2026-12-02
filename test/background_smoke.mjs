// Smoke test: run the real background.js in Node with a minimal chrome.* stub, drive it like the side panel would.
// Needs network access and any Sleeper league ID: node test/background_smoke.mjs <sleeperLeagueId>
const store = {}; const listeners = []; let badge = null;
globalThis.chrome = {
  sidePanel: { setPanelBehavior: async () => {} },
  alarms: { create() {}, onAlarm: { addListener() {} } },
  runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener: f => listeners.push(f) }, lastError: null },
  storage: { local: { get: async k => (Array.isArray(k) ? Object.fromEntries(k.map(x => [x, store[x]])) : { [k]: store[k] }), set: async o => Object.assign(store, o) } },
  action: { setBadgeText: o => { badge = o.text; }, setBadgeBackgroundColor() {} },
  tabs: { query: async () => [], sendMessage() {} },
};
const send = msg => new Promise(ok => { for (const f of listeners) { const keep = f(msg, {}, ok); if (keep !== true) ok(); } });
await import('../background.js');
const id = process.argv[2];
if (!id) { console.log('usage: node test/background_smoke.mjs <sleeperLeagueId>'); process.exit(0); }
await send({ type: 'gwcUseSleeper', leagueId: id });
let v = store.view;
if (v.error) { console.log('ERROR', v.error); process.exit(1); }
console.log(`${v.name} week ${v.week}: ${v.results.length} matchups, live=${v.live}, next kickoff ${v.nextKick ? new Date(v.nextKick).toISOString() : '-'}, badge=${badge}`);
const pickId = v.teams[0].id;
await send({ type: 'gwcSetMyTeam', teamId: pickId });
v = store.view;
const mine = v.results.find(r => r.mine);
console.log(`picked team ${pickId} -> my matchup: ${mine.a.name} vs ${mine.b.name}, ours ${(100 * mine.pOurs).toFixed(1)}% / Sleeper ${(100 * mine.pApp).toFixed(1)}% (side A), badge=${badge}`);
const frozenKeys = Object.keys(store).filter(k => k.startsWith('frozen:'));
console.log('frozen projection cache:', frozenKeys.map(k => `${k} (${Object.keys(store[k]).length} players)`).join(', '));
// playoff odds from the season input the background stored
const { prepare, simulate, scenarios } = await import('../lib/playoffs.js');
const P = (await import('../lib/params.js')).default;
const se = store.season;
let poOk = true;
if (!se) console.log('season: none (no playoffs configured or past the regular season)');
else if (se.error) { console.log('season ERROR', se.error); poOk = false; }
else {
  const S = prepare(se, P.playoffs);
  const t0 = Date.now();
  const sim = simulate(S, { n: 10000 });
  const ms = Date.now() - t0;
  console.log(`season: weeks ${se.firstWeek}-${se.lastRegWeek}, now ${se.week}; rules ${JSON.stringify(se.rules)}; slots ${se.slots.join(',')}`);
  console.log(`  ${Object.keys(se.weekScores).length} completed weeks, ${se.games.length} games, ${S.curG.length} this week, ${S.fut.length} later; sim 10k in ${ms} ms`);
  const names = Object.fromEntries(se.teams.map(t => [t.id, t.name]));
  sim.teams.map((t, i) => ({ ...t, i })).sort((a, b) => b.pPlayoff - a.pPlayoff).forEach(t => {
    const sc = scenarios(S, t.i, se.rules.nPlayoff);
    console.log(`  ${String(names[t.id]).padEnd(24)} ${S.base.W[t.i]}-${S.base.G[t.i] - S.base.W[t.i]}  PF ${S.base.PF[t.i].toFixed(1).padStart(7)}  playoffs ${(100 * t.pPlayoff).toFixed(1).padStart(5)}%  bye ${t.pBye == null ? '-' : (100 * t.pBye).toFixed(1).padStart(5) + '%'}${sc ? (sc.clinched ? '  CLINCHED' : sc.eliminated ? '  ELIMINATED' : `  in-terms ${sc.inTerms.length} out-terms ${sc.outTerms.length}`) : ''}`);
  });
  const sumP = sim.teams.reduce((a, t) => a + t.pPlayoff, 0);
  poOk = Math.abs(sumP - se.rules.nPlayoff) < 1e-6;
}
if (process.env.DUMP) (await import('node:fs')).writeFileSync(process.env.DUMP, JSON.stringify({ view: store.view, config: store.config, season: store.season }));
console.log(badge != null && mine && poOk ? 'PASS' : 'FAIL');
