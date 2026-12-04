// Side panel: renders what the background computed (chrome.storage 'view' and 'season'); the playoff simulation runs
// here, on demand, from the 'season' input.
import P from './lib/params.js';
import { prepare, simulate, scenarios, conditional, rooting, termProb, seedOrder } from './lib/playoffs.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = p => (p >= 0.995 ? '>99' : p <= 0.005 ? '<1' : String(Math.round(100 * p))) + '%';
const pts = v => Number(v || 0).toFixed(1);
const rec = (w, g) => { const l = g - w; const f = x => (Number.isInteger(x) ? x : x.toFixed(1)); return `${f(w)}-${f(l)}`; };
let view = {}, config = {}, season = null, tab = 'matchup', selected = null, stakePick = null;
// charts animate in on the first render and after a click, not on the background refresh (every minute when live)
let animate = true;

// ------------------------------------------------------------------------------------------- matchup tab
const teamRow = (side, p, cls) => `<div class="team ${cls}${p >= 0.5 ? ' lead' : ''}"><span class="nm">${esc(side.name)}</span>`
  + `<span class="sc">${pts(side.points)}</span><span class="pj">${side.projected.toFixed(1)}</span><span class="pc">${pct(p)}</span></div>`;
const head = '<div class="team hd"><span></span><span>Pts</span><span>Proj</span><span>Win</span></div>';
const meter = (pOurs, pApp) => `<div class="meter"><i style="width:${(100 * pOurs).toFixed(1)}%"></i><span class="tick" style="left:${(100 * pApp).toFixed(1)}%"></span></div>`;
const starters = side => side.starters.map(s => `<tr><td class="l">${esc(s.name)}</td><td class="${s.state === 'post' ? 'done' : ''}">${pts(s.x)}</td><td class="p">${s.m.toFixed(1)}</td></tr>`).join('');

function renderMatchup() {
  const app = view.platform === 'espn' ? 'ESPN' : 'Sleeper';
  const res = view.results || [];
  const mine = res.find(r => r.mine);
  $('mine').hidden = !mine;
  if (mine) {
    const flip = mine.b.teamId === view.myTeamId;
    const me = flip ? mine.b : mine.a, opp = flip ? mine.a : mine.b;
    const pO = flip ? 1 - mine.pOurs : mine.pOurs, pA = flip ? 1 - mine.pApp : mine.pApp;
    $('mine').innerHTML = head + teamRow(me, pO, 'me') + teamRow(opp, 1 - pO, '') + meter(pO, pA)
      + `<div class="app"><i class="tk"></i>${app} ${pct(pA)}</div>`
      + `<details><summary>Starters</summary><table>${starters(me)}<tr class="gap"><td></td></tr>${starters(opp)}</table></details>`;
  }
  const others = res.filter(r => !r.mine);
  $('others').hidden = !others.length;
  $('others').innerHTML = (others.length ? `<li class="hdr">${head}</li>` : '') + others.map(r => `<li>${teamRow(r.a, r.pOurs, '')}${teamRow(r.b, 1 - r.pOurs, '')}${meter(r.pOurs, r.pApp)}</li>`).join('');
}

// ------------------------------------------------------------------------------------------- playoffs tab
let po = null;            // { stamp, S, sim, order, exact: Map('i:k' -> scenarios), forced: Map(key -> p) }
function playoffModel() {
  if (!season || season.error || !season.teams) return null;
  const stamp = season.updatedAt;
  if (po && po.stamp === stamp) return po;
  const S = prepare(season, P.playoffs);
  const sim = simulate(S, { n: 10000, seed: 20261201 });
  const { order } = seedOrder(S, S.base, () => 0.5);
  po = { stamp, S, sim, order, exact: new Map(), forced: new Map() };
  return po;
}
function exact(M, i, k) {
  const key = `${i}:${k}`;
  if (!M.exact.has(key)) M.exact.set(key, scenarios(M.S, i, k));
  return M.exact.get(key);
}
// small enough to settle every team's clinch / elimination exactly?
const allExact = M => M.S.curG.filter(g => !g.final).length + M.S.fut.length <= 16;

function renderPlayoffs() {
  const M = playoffModel();
  if (!M) {
    $('standings').innerHTML = season && season.error ? `<p class="muted">${esc(season.error)}</p>` : '';
    $('teamCard').hidden = true;
    return;
  }
  const { S, sim, order } = M;
  const nP = S.rules.nPlayoff, nB = S.rules.nBye || 0;
  const myIdx = season.myTeamId != null ? S.ix.get(String(season.myTeamId)) : null;
  if (selected == null || !S.ix.has(String(selected))) selected = myIdx != null ? S.ids[myIdx] : S.ids[order[0]];
  const ex = allExact(M);
  const cls = nB ? '' : ' nobye';
  const rows = order.map((i, r) => {
    const t = sim.teams[i];
    let poTxt = pct(t.pPlayoff), poCls = 'po', byTxt = nB ? pct(t.pBye) : '';
    if (ex) {
      const e = exact(M, i, nP);
      if (e && e.clinched) poTxt = 'In';
      else if (e && e.eliminated) { poTxt = 'Out'; poCls = 'po out'; }
      const b = nB ? exact(M, i, nB) : null;
      if (b && b.clinched) byTxt = 'Yes'; else if (b && b.eliminated) byTxt = poTxt === 'Out' ? '' : 'No';
    }
    const name = (season.teams.find(x => String(x.id) === String(S.ids[i])) || {}).name || S.ids[i];
    return `<div class="st${cls}${i === myIdx ? ' me' : ''}${String(S.ids[i]) === String(selected) ? ' sel' : ''}${r === nP - 1 ? ' cut' : ''}" data-id="${esc(S.ids[i])}">`
      + `<span class="nm">${esc(name)}</span><span class="rec">${rec(S.base.W[i], S.base.G[i])}</span><span class="pf">${S.base.PF[i].toFixed(0)}</span>`
      + `<span class="${poCls}">${poTxt}</span>${nB ? `<span class="by">${byTxt}</span>` : ''}</div>`;
  }).join('');
  $('standings').innerHTML = `<div class="st hd${cls}"><span></span><span>W-L</span><span>PF</span><span>Playoffs</span>${nB ? '<span>Bye</span>' : ''}</div>` + rows;
  renderTeam(M, S.ix.get(String(selected)), myIdx);
}

const nameOf = id => ((season.teams.find(x => String(x.id) === String(id)) || {}).name) || `Team ${id}`;

// another game's result, named by the team closer to team i in the standings ("X win" / "Y loss")
function resultName(S, i, w, l) {
  const wp = j => (S.base.G[j] ? S.base.W[j] / S.base.G[j] : 0);
  const gap = j => Math.abs(wp(j) - wp(i));
  return gap(w) <= gap(l) ? `${nameOf(S.ids[w])}\u00a0win` : `${nameOf(S.ids[l])}\u00a0loss`;   // win / loss never wraps alone
}
// P(team i finishes within k) with this week's results fixed: games are fixed in a separate simulation, this team's
// median result (if any) is then conditioned on within it
const MED = -1;
function forced(M, i, k, cons) {
  const key = `${i}:${k}:${cons.map(c => c.join('_')).join(',')}`;
  if (!M.forced.has(key)) {
    const games = cons.filter(c => c[0] !== MED), med = cons.find(c => c[0] === MED);
    const sim = simulate(M.S, { n: 5000, seed: 20261202, force: new Map(games) });
    let hit = 0, tot = 0;
    for (let s = 0; s < sim.N; s++) {
      if (med && ((sim.medMask[s] >> i) & 1) !== med[1]) continue;
      tot++;
      if (sim.ranks[s * M.S.n + i] <= k) hit++;
    }
    M.forced.set(key, tot ? hit / tot : null);
  }
  return M.forced.get(key);
}

function renderTeam(M, i, myIdx) {
  const { S, sim } = M;
  const nP = S.rules.nPlayoff, nB = S.rules.nBye || 0;
  const t = sim.teams[i];
  const card = $('teamCard');
  card.hidden = false;
  // finishing spot: each playoff seed, then out, then last (when last place is not itself a playoff spot)
  const hasLast = S.n - 1 > nP, pLast = t.rank[S.n - 1];
  const bars = [];
  for (let r = 0; r < nP; r++) bars.push([String(r + 1), t.rank[r], '']);
  bars.push(['Out', 1 - t.pPlayoff - (hasLast ? pLast : 0), 'out']);
  if (hasLast) bars.push(['Last', pLast, 'last']);
  const mx = Math.max(...bars.map(b => b[1]), 1e-9);
  let html = `<div class="tt${i === myIdx ? ' me' : ''}">${esc(nameOf(S.ids[i]))}</div><div class="seeds">`
    + bars.map(([lab, p, c], n) => `<div class="sd ${c}" style="--k:${n}"><span class="v">${p >= 0.005 ? Math.round(100 * p) : ''}</span><i style="height:${(36 * p / mx).toFixed(1)}px"></i><span>${lab}</span></div>`).join('')
    + '</div>';

  // everything still open for this team (playoffs, bye, #1 seed, last place); pick which one the rest of the card is about.
  // Each stake is "finish within k" (p); label: the chip; odds: "Playoff odds if…"; inT / outT: the scenario titles.
  // Last place is k = n - 1 (finish anywhere but last), shown the other way round (inv): the chance of finishing last.
  const mk = (id, k, label, odds, spot, race, p) => ({ id, k, label, odds, p, inT: `Clinch ${spot} with`, outT: `Eliminated from ${race} contention with` });
  const stakes = [mk('playoffs', nP, 'Playoffs', 'Playoff', 'a playoff spot', 'playoff', t.pPlayoff)];
  if (nB > 1) stakes.push(mk('bye', nB, 'Bye', 'Bye', 'a bye', 'bye', t.pBye));
  if (nP > 1) stakes.push(mk('first', 1, '#1 seed', '#1 seed', 'the #1 seed', '#1 seed', t.pFirst));
  if (hasLast) stakes.push({ id: 'last', k: S.n - 1, label: 'Last place', odds: 'Last place', p: 1 - pLast, inv: true,
    inT: 'Safe from last place with', outT: 'Locked into last place with' });
  // a race gets a chip while it is still open, and not when the team's side of it never happens in the simulation
  // (only a tiebreak it can't realistically win keeps it alive)
  const open = stakes.map(st => ({ ...st, e: exact(M, i, st.k) }))
    .filter(st => !(st.e ? st.e.clinched || st.e.eliminated : st.p >= 0.9995) && st.p > 0.0005);
  // the one you picked last, else the first that is still a real question
  const stake = open.find(st => st.id === stakePick) || open.find(st => st.p > 0.01 && st.p < 0.99) || open[0] || null;
  const sc = stake ? stake.e : null;
  if (open.length) html += '<div class="chips">' + open.map(st => `<button type="button" data-stake="${st.id}"${st === stake ? ' class="on"' : ''}>${st.label} ${pct(st.inv ? 1 - st.p : st.p)}</button>`).join('') + '</div>';
  if (stake && S.curG.length) {
    const k = stake.k;
    const openIdx = S.curG.map((x, gi) => gi).filter(gi => !S.curG[gi].final);
    // a result is [key, bit]: key = game index (bit 1 = side a wins) or MED (bit 1 = this team beats the median).
    // Exact In/Out when every result combination meeting all of them is settled, else the simulated share.
    const settled = cons => {
      if (!sc) return null;
      let all = null;
      for (let c = 0; c < sc.status.length; c++) {
        if (!cons.every(([key, bit]) => ((c >> (key === MED ? openIdx.length : openIdx.indexOf(key))) & 1) === bit)) continue;
        const st = sc.status[c];
        if (all === null) all = st; else if (all !== st) return null;
      }
      return all === 1 ? 'In' : all === -1 ? 'Out' : null;
    };
    const holds = (cons, m, med) => cons.every(([key, bit]) => (key === MED ? (med >> i) & 1 : (m >> key) & 1) === bit);
    const cond = cons => conditional(S, sim, i, k, (m, med) => holds(cons, m, med));
    const flip = cons => cons.map(([key, bit]) => [key, 1 - bit]);
    // each cell: settled (In / Out, or Safe / Last) or the change from the team's odds now, in points; green is good for
    // the team, so for last place a drop is green
    const cell = (cons, p) => {
      const s = settled(cons);
      if (s) return `<b class="${s === 'In' ? 'up' : 'dn'}">${stake.inv ? (s === 'In' ? 'Safe' : 'Last') : s}</b>`;
      if (p == null) return '';
      const d = Math.round(100 * (p - stake.p)), v = stake.inv ? -d : d;
      const txt = v > 0 ? `+${v}%` : `−${-v}%`;
      return d > 0 ? `<b class="up">${txt}</b>` : d < 0 ? `<b class="dn">${txt}</b>` : '0%';
    };
    // the games that matter this week: { r: the result that helps, y / n: odds if it happens / if not, and both names }
    const games = [];
    const g = S.curG.findIndex(x => x.a === i || x.b === i);
    if (g >= 0 && !S.curG[g].final) {
      const r = [g, S.curG[g].a === i ? 1 : 0];
      const y = cond([r]), n = cond(flip([r]));
      if (y && n) games.push({ r, y: y.p, n: n.p, good: 'Win', bad: 'Loss', own: true });
    }
    if (S.rules.median) {
      const y = cond([[MED, 1]]), n = cond([[MED, 0]]);
      if (y && n && Math.abs(y.p - n.p) >= 0.01) games.push({ r: [MED, 1], y: y.p, n: n.p, good: 'Beat median', bad: 'Below median', own: true });
    }
    rooting(S, sim, i, k).filter(r => !r.mine && r.pA != null && r.pB != null && Math.abs(r.pA - r.pB) >= 0.01)
      .sort((x, y) => Math.abs(y.pA - y.pB) - Math.abs(x.pA - x.pB)).slice(0, 4).forEach(r => {
        const bit = r.pA >= r.pB ? 1 : 0, G = S.curG[r.gi], [w, l] = bit ? [G.a, G.b] : [G.b, G.a];
        games.push({ r: [r.gi, bit], y: bit ? r.pA : r.pB, n: bit ? r.pB : r.pA, good: resultName(S, i, w, l), bad: resultName(S, i, l, w) });
      });
    // one row per game: whichever result moves the odds more (an exact In / Out counts most), and by how much
    const rows = games.map(x => {
      const ys = settled([x.r]), ns = settled(flip([x.r]));
      const sy = ys ? 2 : Math.abs(x.y - stake.p), sn = ns ? 2 : Math.abs(x.n - stake.p);
      return { ...x, s: Math.max(sy, sn), row: sy >= sn ? [x.good, [x.r], x.y] : [x.bad, flip([x.r]), x.n] };
    });
    const shown = rows.filter(x => x.own).concat(rows.filter(x => !x.own).sort((a, b) => b.s - a.s));
    const line = (lab, v, c = '', n = 0) => `<div class="yn${c}" style="--k:${n}"><span>${esc(lab)}</span><span>${v}</span></div>`;
    if (shown.length) {
      html += `<div class="sec"><h3>${esc(stake.odds)} odds if…</h3>` + shown.map((x, n) => line(x.row[0], cell(x.row[1], x.row[2]), '', n)).join('');
      // every listed game going this team's way, or every one against it (simulated with those results fixed)
      if (shown.length > 1) {
        const best = shown.map(x => x.r), worst = flip(best);
        html += line('Best case', cell(best, forced(M, i, k, best)), ' gap', shown.length)
          + line('Worst case', cell(worst, forced(M, i, k, worst)), '', shown.length + 1);
      }
      html += '</div>';
    }
    if (sc) html += scenarioHtml(M, i, k, sc, stake);
  }
  card.innerHTML = html;
}

function scenarioHtml(M, i, k, sc, st) {
  const { S, sim } = M;
  const openIdx = S.curG.map((g, gi) => gi).filter(gi => !S.curG[gi].final);
  const lit = ({ v, bit }) => {
    const L = sc.vars[v];
    if (L.median) return bit ? 'Beat median' : 'Below median';
    const winner = bit ? L.a : L.b, loser = bit ? L.b : L.a;
    if (String(winner) === String(S.ids[i])) return 'Win';
    if (String(loser) === String(S.ids[i])) return 'Loss';
    return resultName(S, i, S.ix.get(String(winner)), S.ix.get(String(loser)));
  };
  const term = t => t.map(lit).sort((a, b) => (a === 'Win' || a === 'Loss' ? -1 : b === 'Win' || b === 'Loss' ? 1 : 0)).join(' + ');
  const titles = [st.inT, st.outT, sc.final ? 'Comes down to tiebreaker' : null];
  let html = '';
  const block = (title, terms, withP) => {
    if (!title || !terms.length || terms.some(t => !t.length)) return '';
    return `<div class="sec"><h3>${esc(title)}</h3>` + terms.slice(0, 6).map(t => {
      const p = withP ? termProb(S, sim, i, k, t, openIdx.length, openIdx) : null;
      return `<div class="ln"><span>${esc(term(t))}</span><span>${p ? pct(st.inv ? 1 - p.p : p.p) : ''}</span></div>`;
    }).join('') + '</div>';
  };
  html += block(titles[0], sc.inTerms, false);
  html += block(titles[1], sc.outTerms, false);
  html += block(titles[2], sc.openTerms, true);
  return html;
}

// ------------------------------------------------------------------------------------------- shell
function render() {
  document.body.classList.toggle('anim', animate);
  animate = false;
  $('league').innerHTML = view.name ? `${esc(view.name)}<span class="wk">Week ${esc(view.week)}</span>` : '';
  $('live').hidden = !view.live;
  $('refresh').disabled = !!view.busy || !config.leagueId;
  $('error').hidden = !view.error; $('error').textContent = view.error || '';
  $('setup').hidden = !!config.leagueId;
  const res = view.results || [];
  const needPick = res.length > 0 && view.myTeamId == null;
  $('pick').hidden = !needPick;
  if (needPick) $('team').innerHTML = '<option value="">Your team…</option>' + (view.teams || []).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  const hasPo = !!(season && season.teams && !season.error);
  $('tabs').hidden = !hasPo;
  if (!hasPo) tab = 'matchup';
  for (const b of $('tabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === tab);
  $('matchupView').hidden = tab !== 'matchup';
  $('playoffView').hidden = tab !== 'playoffs';
  if (tab === 'matchup') renderMatchup(); else renderPlayoffs();
}

async function load() {
  const s = await chrome.storage.local.get(['view', 'config', 'season', 'uiTab', 'uiStake']);
  view = s.view || {}; config = s.config || {}; season = s.season || null; tab = s.uiTab || 'matchup'; stakePick = s.uiStake || null;
  render();
}
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local') return;
  if (c.view) view = c.view.newValue || {};
  if (c.config) config = c.config.newValue || {};
  if (c.season) season = c.season.newValue || null;
  if (c.view || c.config || c.season) render();
});
$('tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  tab = b.dataset.tab;
  chrome.storage.local.set({ uiTab: tab });
  animate = true;
  render();
});
$('teamCard').addEventListener('click', e => {
  const b = e.target.closest('button[data-stake]');
  if (!b) return;
  stakePick = b.dataset.stake;
  chrome.storage.local.set({ uiStake: stakePick });
  animate = true;
  render();
});
$('standings').addEventListener('click', e => {
  const r = e.target.closest('.st[data-id]');
  if (!r) return;
  selected = r.dataset.id;
  animate = true;
  render();
});
$('refresh').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'gwcRefresh' }));
$('team').addEventListener('change', e => { if (e.target.value) chrome.runtime.sendMessage({ type: 'gwcSetMyTeam', teamId: Number(e.target.value) }); });
$('sleeperForm').addEventListener('submit', e => {
  e.preventDefault();
  const id = $('sleeperId').value.trim();
  if (/^\d{6,}$/.test(id)) chrome.runtime.sendMessage({ type: 'gwcUseSleeper', leagueId: id });
});
load();
chrome.runtime.sendMessage({ type: 'gwcRefresh' });
