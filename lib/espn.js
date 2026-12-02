// ESPN fantasy football league -> normalized matchups. Read-only; the request runs with your own ESPN login.
export function espnLeagueUrl(leagueId, seasonId, scoringPeriodId) {
  const base = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${seasonId}/segments/0/leagues/${leagueId}`;
  return `${base}?view=mTeam&view=mMatchupScore&view=mBoxscore&view=mSettings&view=mStatus` + (scoringPeriodId ? `&scoringPeriodId=${scoringPeriodId}` : '');
}

const POS = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'DEF' };
const BENCH = new Set([20, 21]);          // bench, injured reserve
const sumStats = (st, ids) => ids.reduce((a, id) => a + (Number(st && st[id]) || 0), 0);

export function parseEspnLeague(d, swid = null) {
  const week = d.scoringPeriodId || (d.status && d.status.latestScoringPeriod);
  // the matchup period that contains this scoring period (NFL week); playoff rounds can span two weeks
  const mp = (((d.settings || {}).scheduleSettings || {}).matchupPeriods) || {};
  const hit = Object.entries(mp).find(([, wks]) => (wks || []).map(Number).includes(Number(week)));
  const period = hit ? Number(hit[0]) : week;
  const earlierWeeks = hit ? hit[1].map(Number).filter(w => w < week) : [];
  const ss = (d.settings || {}).scoringSettings || {};
  const items = (((d.settings || {}).scoringSettings || {}).scoringItems) || [];
  const recItem = items.find(i => i.statId === 53);
  const rec = recItem ? Number(recItem.points) || 0 : 0;
  const teams = {};
  for (const t of d.teams || []) {
    teams[t.id] = { id: t.id, name: t.name || `${t.location || ''} ${t.nickname || ''}`.trim() || t.abbrev || `Team ${t.id}`,
      abbrev: t.abbrev, owners: (t.owners || []).map(o => String(o).toUpperCase()) };
  }
  const me = swid ? String(swid).toUpperCase() : null;
  const myTeam = me ? Object.values(teams).find(t => t.owners.includes(me)) : null;
  const side = (s, isHome, playoff) => {
    // points that count but are not on this week's roster: home-team bonus, manual adjustments, earlier weeks of a
    // two-week playoff round (ESPN's own client adds the same)
    const earlier = earlierWeeks.reduce((a, w) => a + (Number((s.pointsByScoringPeriod || {})[w]) || 0), 0);
    const bonus = (isHome ? Number(playoff ? ss.playoffHomeTeamBonus : ss.homeTeamBonus) || 0 : 0) + (Number(s.adjustment) || 0) + earlier;
    const entries = ((s.rosterForCurrentScoringPeriod || {}).entries) || [];
    const starters = [];
    for (const e of entries) {
      if (BENCH.has(e.lineupSlotId)) continue;
      const pl = (e.playerPoolEntry || {}).player || {};
      const stats = pl.stats || [];
      const pick = src => stats.find(x => x.statSourceId === src && x.scoringPeriodId === week && x.statSplitTypeId === 1);
      const act = pick(0), proj = pick(1);
      const pos = POS[pl.defaultPositionId] || 'other';
      const raw = act && act.stats, praw = proj && proj.stats;
      starters.push({
        id: String(pl.id ?? e.playerId), name: pl.fullName || 'Player', pos, nflTeam: pl.proTeamId || null,
        m: proj ? Number(proj.appliedTotal) || 0 : 0, c: proj ? Number(proj.appliedTotalCeiling) || 0 : 0,
        x: act ? Number(act.appliedTotal) || 0 : 0, out: pl.injuryStatus === 'OUT',
        oppCum: act ? sumStats(raw, ['0', '23', '58']) : null,      // pass attempts + rushes + targets so far
        projOpp: proj ? sumStats(praw, ['0', '23', '58']) : null,
        pa: pos === 'DEF' && raw && raw['120'] != null ? Number(raw['120']) : null,
        projPa: pos === 'DEF' && praw && praw['120'] != null ? Number(praw['120']) : null,
      });
    }
    return { teamId: s.teamId, name: (teams[s.teamId] || {}).name || `Team ${s.teamId}`, starters, bonus,
      espnPoints: s.totalPointsLive ?? s.totalPoints ?? null, espnProjected: s.totalProjectedPointsLive ?? null };
  };
  const matchups = (d.schedule || []).filter(m => m.matchupPeriodId === period && m.home && m.away)
    .map(m => { const po = m.playoffTierType && m.playoffTierType !== 'NONE'; return { id: m.id, a: side(m.home, true, po), b: side(m.away, false, po) }; });
  return { platform: 'espn', leagueId: String(d.id), season: d.seasonId, week, matchupPeriod: period,
    name: (d.settings || {}).name || 'ESPN league', rec, teams, myTeamId: myTeam ? myTeam.id : null, matchups };
}
