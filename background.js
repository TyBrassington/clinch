// Clinch background: reads your league (read-only), live NFL game state, computes win chances and keeps
// them fresh: every minute while any game is on (or about to start) or the side panel is open, every 15 minutes
// otherwise, and a few seconds after you click on your league's page (a lineup change, say).
import { espnLeagueUrl, parseEspnLeague } from './lib/espn.js';
import { sleeperUrls, indexRows, parseSleeperLeague } from './lib/sleeper.js';
import { scoreboardUrl, parseScoreboard } from './lib/nfl.js';
import { computeLeague } from './lib/compute.js';
import { seasonFromSleeper, seasonFromEspn, nflWeek, espnProjMap } from './lib/season.js';

const LIVE_MS = 55e3, IDLE_MS = 15 * 60e3, PROJ_TTL_MS = 30 * 60e3, SOON_MS = 15 * 60e3, SEASON_TTL_MS = 12 * 3600e3;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
const ensureAlarm = () => chrome.alarms.create('gwc-tick', { periodInMinutes: 1 });
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'gwc-tick') tick(); });

const get = async k => (await chrome.storage.local.get(k))[k];
const set = (k, v) => chrome.storage.local.set({ [k]: v });
const patchView = async p => set('view', { ...((await get('view')) || {}), ...p });

async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const guessSeason = () => { const d = new Date(); return d.getMonth() < 2 ? d.getFullYear() - 1 : d.getFullYear(); };

async function fetchEspn(cfg, scoringPeriodId) {
  const url = espnLeagueUrl(cfg.leagueId, cfg.season || guessSeason(), scoringPeriodId);
  try {                                                   // 1) directly, with your ESPN cookies
    const j = await getJSON(url, { credentials: 'include' });
    if (j && Array.isArray(j.teams) && Array.isArray(j.schedule)) return { j, swid: cfg.swid };
  } catch (e) { /* private league: fall through to the page */ }
  const tabs = await chrome.tabs.query({ url: 'https://fantasy.espn.com/football/*' });
  for (const t of tabs) {                                 // 2) through an open ESPN tab, exactly as the page itself reads it
    const res = await new Promise(ok => chrome.tabs.sendMessage(t.id, { type: 'gwcFetchEspn', url }, r => { void chrome.runtime.lastError; ok(r); }));
    if (res && res.ok && res.j && Array.isArray(res.j.teams)) return { j: res.j, swid: res.swid || cfg.swid };
  }
  throw new Error('ESPN needs your login: keep your league open on fantasy.espn.com in this window.');
}

let projCache = { key: null, at: 0, rows: null };
async function fetchSleeper(cfg) {
  const API = 'https://api.sleeper.app';
  const [state, league] = await Promise.all([getJSON(`${API}/v1/state/nfl`), getJSON(`${API}/v1/league/${cfg.leagueId}`)]);
  const season = Number(league.season), week = Number(state.week || state.display_week);
  const U = sleeperUrls(cfg.leagueId, season, week);
  const key = `${season}:${week}`;
  if (projCache.key !== key || Date.now() - projCache.at > PROJ_TTL_MS) projCache = { key, at: Date.now(), rows: indexRows(await getJSON(U.proj)) };
  const [users, rosters, matchups, stats] = await Promise.all([getJSON(U.users), getJSON(U.rosters), getJSON(U.matchups), getJSON(U.stats)]);
  const parsed = parseSleeperLeague({ league, users, rosters, matchups, proj: projCache.rows, stats: indexRows(stats), week, myRosterId: cfg.myTeamId ?? null });
  return { parsed, raw: { league, rosters, matchups, week, season } };
}

// ------------------------------------------------------------------ season data for playoff odds (slow-changing: 12 h cache)
async function cached(key, ttl, fn, stamp = null) {
  const c = await get(key);
  if (c && c.stamp === stamp && Date.now() - c.at < ttl) return c.v;
  const v = await fn();
  await set(key, { at: Date.now(), stamp, v });
  return v;
}
async function nflFuture(season, weeks) {            // { u: { espnTeamId: oppId } } for the given NFL weeks
  const out = {};
  for (const [u, nflWk] of weeks) out[u] = await cached(`nflwk:${season}:${nflWk}`, SEASON_TTL_MS, async () => nflWeek(parseScoreboard(await getJSON(scoreboardUrl(season, nflWk)))));
  return out;
}
let prevProjCache = { key: null, rows: null };
async function sleeperSeason(cfg, raw, league, results, sb) {
  const API = 'https://api.sleeper.app';
  const s = raw.league.settings || {};
  const first = Number(s.start_week) || 1, R = (Number(s.playoff_week_start) || 15) - 1;
  if (!Number(s.playoff_teams) || raw.week > R) return null;
  const weeks = {};
  for (let wk = first; wk <= R; wk++) {
    // past weeks are re-read once after each week turns over (final scores), future weeks only carry the schedule
    weeks[wk] = wk === raw.week ? raw.matchups
      : await cached(`slm:${cfg.leagueId}:${wk}`, SEASON_TTL_MS, async () => (await getJSON(`${API}/v1/league/${cfg.leagueId}/matchups/${wk}`))
        .map(m => ({ roster_id: m.roster_id, matchup_id: m.matchup_id, points: m.points, custom_points: m.custom_points })),
      wk < raw.week ? `past@${raw.season}:${raw.week}` : 'future');
  }
  const pk = `${raw.season}:${raw.week - 1}`;
  if (prevProjCache.key !== pk) prevProjCache = { key: pk, rows: raw.week > 1 ? indexRows(await getJSON(sleeperUrls(cfg.leagueId, raw.season, raw.week - 1).proj)) : {} };
  const fut = [];
  for (let u = raw.week + 1; u <= R; u++) fut.push([u, u]);
  return seasonFromSleeper({ league: raw.league, rosters: raw.rosters, teamNames: Object.fromEntries(Object.values(league.teams).map(t => [t.id, t.name])),
    week: raw.week, weeks, projNow: projCache.rows || {}, projPrev: prevProjCache.rows, nflNow: nflWeek(sb),
    nflFuture: await nflFuture(raw.season, fut), results });
}
async function espnSeason(cfg, j, league, results, sb) {
  const sch = (j.settings || {}).scheduleSettings || {};
  const R = Number(sch.matchupPeriodCount) || 14;
  if (!Number(sch.playoffTeamCount) || league.matchupPeriod > R) return null;
  const sp = league.week;
  const prev = sp > 1 ? await cached(`espnprev:${cfg.leagueId}`, SEASON_TTL_MS, async () => espnProjMap((await fetchEspn(cfg, sp - 1)).j, sp - 1),
    `${league.season}:${sp - 1}`) : {};
  const mp = sch.matchupPeriods || {};
  const fut = [];
  for (let u = league.matchupPeriod + 1; u <= R; u++) fut.push([u, Math.min(...((mp[u] || [u]).map(Number)))]);
  return seasonFromEspn({ d: j, prev, period: league.matchupPeriod, scoringPeriod: sp, rec: league.rec, nflNow: nflWeek(sb),
    nflFuture: await nflFuture(league.season, fut), results });
}

let running = null;
function refresh() {
  if (running) return running;
  running = (async () => {
    const cfg = await get('config');
    if (!cfg || !cfg.leagueId) return;
    await patchView({ busy: true });
    let league, espnRaw = null, sleeperRaw = null;
    if (cfg.platform === 'espn') {
      const { j, swid } = await fetchEspn(cfg);
      espnRaw = j;
      league = parseEspnLeague(j, swid);
      if (league.myTeamId == null && cfg.myTeamId != null) league.myTeamId = cfg.myTeamId;
    } else ({ parsed: league, raw: sleeperRaw } = await fetchSleeper(cfg));
    const sb = parseScoreboard(await getJSON(scoreboardUrl(league.season, league.week)));
    const fkey = `frozen:${league.platform}:${league.leagueId}:${league.season}:${league.week}`;
    const { results, frozen } = computeLeague(league, sb, (await get(fkey)) || {});
    await set(fkey, frozen);
    const inLeague = results.flatMap(r => r.a.starters.concat(r.b.starters));
    const live = inLeague.some(s => s.state === 'in');
    const kicks = Object.values(sb.teams).filter(t => t.state === 'pre').map(t => Date.parse(t.kickoff)).filter(Number.isFinite);
    const view = { platform: league.platform, leagueId: league.leagueId, name: league.name, season: league.season, week: league.week,
      myTeamId: league.myTeamId ?? null, teams: Object.values(league.teams).map(t => ({ id: t.id, name: t.name })),
      results, live, nextKick: kicks.length ? Math.min(...kicks) : null, updatedAt: Date.now(), busy: false, error: null };
    await set('view', view);
    badge(view);
    let season = null;
    try {
      season = espnRaw ? await espnSeason(cfg, espnRaw, league, results, sb) : await sleeperSeason(cfg, sleeperRaw, league, results, sb);
      if (season) Object.assign(season, { leagueId: league.leagueId, myTeamId: league.myTeamId ?? null, updatedAt: Date.now() });
    } catch (e) { season = { error: String((e && e.message) || e) }; }
    await set('season', season);
  })().catch(e => patchView({ busy: false, error: String((e && e.message) || e), errorAt: Date.now() }))
    .finally(() => { running = null; });
  return running;
}

function badge(v) {
  const r = (v.results || []).find(x => x.mine);
  if (!r) { chrome.action.setBadgeText({ text: '' }); return; }
  const p = r.a.teamId === v.myTeamId ? r.pOurs : 1 - r.pOurs;
  chrome.action.setBadgeText({ text: String(Math.round(100 * p)) });
  chrome.action.setBadgeBackgroundColor({ color: p >= 0.5 ? '#1d7548' : '#b0352d' });
}

// is the side panel open in any window? (Chrome 116+)
const panelOpen = async () => {
  try { return (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length > 0; } catch { return false; }
};

async function tick() {
  const v = (await get('view')) || {};
  const now = Date.now(), age = now - (v.updatedAt || 0);
  const soon = v.nextKick && v.nextKick - now < SOON_MS;
  if (!v.updatedAt || age >= IDLE_MS || (age >= LIVE_MS && (v.live || soon || await panelOpen()))) refresh();
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!msg) return;
  if (msg.type === 'gwcRegister') {                       // a league page is open: follow it
    (async () => {
      const cfg = (await get('config')) || {};
      const same = cfg.platform === msg.platform && cfg.leagueId === msg.leagueId;
      const next = { platform: msg.platform, leagueId: msg.leagueId,
        season: msg.season ? Number(msg.season) : (same ? cfg.season ?? null : null),
        swid: msg.swid || (same ? cfg.swid : null) || null, myTeamId: same ? cfg.myTeamId ?? null : null };
      await set('config', next);
      if (!same) { await set('view', {}); await set('season', null); refresh(); } else if (msg.swid && !cfg.swid) refresh();
      send({ ok: true });
    })();
    return true;
  }
  // gwcPoke: you clicked on your league's page (the content scripts space these at least 20 s apart)
  if (msg.type === 'gwcRefresh' || msg.type === 'gwcPoke') { refresh(); send({ ok: true }); return; }
  if (msg.type === 'gwcSetMyTeam' || msg.type === 'gwcUseSleeper') {
    (async () => {
      const cfg = (await get('config')) || {};
      const next = msg.type === 'gwcSetMyTeam' ? { ...cfg, myTeamId: msg.teamId } : { platform: 'sleeper', leagueId: String(msg.leagueId), myTeamId: null };
      await set('config', next);
      if (msg.type === 'gwcUseSleeper') { await set('view', {}); await set('season', null); }
      await refresh();
      send({ ok: true });
    })();
    return true;
  }
});
