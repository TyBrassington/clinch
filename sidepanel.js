// Side panel: renders what the background computed (chrome.storage 'view' and 'season'); the playoff simulation runs
// here, on demand, from the 'season' input.
import P from './lib/params.js';
import { prepare, simulate, scenarios, conditional, rooting, termProb, seedOrder, reached, DIV } from './lib/playoffs.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = p => (p >= 0.995 ? '>99' : p <= 0.005 ? '<1' : String(Math.round(100 * p))) + '%';
// the two sides of one game, as whole numbers that add up to 100
const pctPair = p => { if (p >= 0.995) return ['>99%', '<1%']; if (p <= 0.005) return ['<1%', '>99%']; const a = Math.round(100 * p); return [`${a}%`, `${100 - a}%`]; };
const pts = v => Number(v || 0).toFixed(1);
const rec = (w, g) => { const l = g - w; const f = x => (Number.isInteger(x) ? x : x.toFixed(1)); return `${f(w)}–${f(l)}`; };
const ord = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
// the tabs are 'matchup' (This week) and 'playoffs' (Season): the names stored as uiTab since 1.0
let view = {}, config = {}, season = null, tab = 'matchup', selected = null, cardOpen = true, stakePick = null;
// charts animate in on the first render and after a click, not on the background refresh (every minute when live)
let animate = true;
// a refresh asked for from the panel is announced to screen readers; the background's own refreshes are not
let asked = false, sawBusy = false;

const name = (t, cls = '') => `<span class="trunc${cls}" title="${esc(t)}">${esc(t)}</span>`;
const YOU = '<span class="you">You</span>';
const CHEV = '<svg class="chev" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.25 7 9l4-3.75"/></svg>';
const ends = v => (v <= 0 ? ' data-end="0"' : v >= 100 ? ' data-end="100"' : '');

// ------------------------------------------------------------------------------------------- this week
// one game's bar: the first team's share filled from the left, and the platform's own number for that team as a line
// with its label (left out when the platform gives none). data-g names the bar, so a refresh can move it (see glide).
function winBar(first, second, p, pApp, app) {
  const [wa, wb] = pctPair(p);
  const has = Number.isFinite(pApp);
  const label = `Win %: ${first.name} ${wa}, ${second.name} ${wb}.` + (has ? ` ${app} has ${first.name} at ${pct(pApp)}.` : '');
  return `<div class="barwrap${has ? '' : ' bare'}" data-g="w:${esc(first.teamId)}:${esc(second.teamId)}" style="--a:${(100 * p).toFixed(2)}${has ? `;--p:${(100 * pApp).toFixed(2)}` : ''}" role="img" aria-label="${esc(label)}">`
    + `<div class="wbar"><div class="wbar-in"><i${ends(100 * p)}></i></div>${has ? '<span class="mk"></span>' : ''}</div>`
    + (has ? `<span class="mk-l" aria-hidden="true">${app} ${esc(pct(pApp))}</span>` : '') + '</div>';
}

function renderWeek() {
  const app = view.platform === 'espn' ? 'ESPN' : 'Sleeper';
  const res = view.results || [];
  const mine = res.find(r => r.mine);
  $('mine').hidden = !mine;
  if (mine) {
    const flip = mine.b.teamId === view.myTeamId;
    const me = flip ? mine.b : mine.a, opp = flip ? mine.a : mine.b;
    const pO = flip ? 1 - mine.pOurs : mine.pOurs, pA = Number.isFinite(mine.pApp) ? (flip ? 1 - mine.pApp : mine.pApp) : null;
    // the < or > of "<1%" and ">99%" is set small, like the % sign
    const big = s => { const m = /^([<>])(\d+)%$/.exec(s); return `<span class="big">${m ? `<small class="pre">${esc(m[1])}</small>${m[2]}` : s.slice(0, -1)}<small>%</small></span>`; };
    const stat = (label, a, b, cls) => `<div><dt>${label}</dt><dd class="${cls}"><span class="sr-only">${esc(me.name)} </span>${a}</dd>`
      + `<dd class="${cls} end"><span class="sr-only">${esc(opp.name)} </span>${b}</dd></div>`;
    const [wa, wb] = pctPair(pO);
    $('mine').innerHTML = '<h2 id="mineH" class="sr-only">Your game</h2>'
      + `<div class="slab-names"><span class="named">${name(me.name)}${YOU}</span>${name(opp.name, ' end')}</div>`
      + `<div class="slab-wp" aria-hidden="true">${big(wa)}${big(wb)}</div>`
      + winBar(me, opp, pO, pA, app)
      + `<dl class="tape">${stat('Pts', pts(me.points), pts(opp.points), 'pts')}${stat('Proj', me.projected.toFixed(1), opp.projected.toFixed(1), '')}</dl>`;
  }
  const others = res.filter(r => !r.mine);
  $('others').hidden = !others.length;
  const unit = (v, u) => `<span>${v} <span class="muted">${u}</span></span>`;
  const side = (s, cls = '') => `<div class="g-team${cls}">${name(s.name)}<span class="pairs sm">${unit(pts(s.points), 'Pts')}${unit(s.projected.toFixed(1), 'Proj')}</span></div>`;
  const game = r => {
    const [wa, wb] = pctPair(r.pOurs);
    return `<li class="g"><div class="g-teams">${side(r.a)}${side(r.b, ' end')}</div>`
      + `<div class="g-win"><span class="fig-lg" aria-hidden="true">${esc(wa)}</span>${winBar(r.a, r.b, r.pOurs, r.pApp, app)}<span class="fig-lg end" aria-hidden="true">${esc(wb)}</span></div></li>`;
  };
  $('others').innerHTML = others.length ? `<h2 id="othersH" class="sr-only">${mine ? 'Other games' : 'Games'}</h2><ul class="games">${others.map(game).join('')}</ul>` : '';
}

// ------------------------------------------------------------------------------------------- season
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

const nameOf = id => String((season.teams.find(x => String(x.id) === String(id)) || {}).name ?? '').trim() || `Team ${id}`;

function renderSeason() {
  const el = $('seasonView');
  const M = playoffModel();
  if (!M) {
    el.innerHTML = season && season.error ? `<p class="muted">${esc(season.error)}</p>` : '';
    return;
  }
  const { S, sim, order } = M;
  const nP = S.rules.nPlayoff, nB = S.rules.nBye || 0;
  const myIdx = season.myTeamId != null ? S.ix.get(String(season.myTeamId)) : null;
  if (selected == null || !S.ix.has(String(selected))) selected = S.ids[myIdx != null ? myIdx : order[0]];
  // settled for certain: In or Out, in the table and the card alike; otherwise the simulated chance
  const ex = allExact(M);
  const word = e => (e && e.clinched ? 'In' : e && e.eliminated ? 'Out' : null);
  const cell = (label, v) => `<span class="fig end${v === 'Out' ? ' off' : ''}"><span class="sr-only">${label} </span>${esc(v)}</span>`;
  const rows = order.map((i, r) => {
    const t = sim.teams[i], id = String(S.ids[i]), isOpen = cardOpen && id === String(selected);
    return `<li class="row${i === myIdx ? ' me' : ''}${isOpen ? ' open' : ''}">`
      + `<button class="row-btn st-grid" type="button" data-id="${esc(id)}" data-k="team-${esc(id)}" aria-expanded="${isOpen}">`
      + `<span class="end">${r + 1}</span>`
      + `<span class="who"><span class="named">${name(nameOf(id))}${i === myIdx ? YOU : ''}</span>`
      + `<span class="pairs sm muted"><span>${rec(S.base.W[i], S.base.G[i])}</span><span>${S.base.PF[i].toFixed(0)} PF</span></span></span>`
      + cell('Playoffs', (ex && word(exact(M, i, nP))) || pct(t.pPlayoff)) + (nB ? cell('Bye', (ex && word(exact(M, i, nB))) || pct(t.pBye)) : '')
      + CHEV + '</button>' + (isOpen ? teamCard(M, i) : '') + '</li>';
  });
  el.classList.toggle('nobye', !nB);
  // the playoff threshold sits between two lists, so the standings stay lists of teams and nothing else
  el.innerHTML = `<div class="st-head st-grid"><h2>Standings</h2><span class="sm muted end" aria-hidden="true">Playoffs</span>${nB ? '<span class="sm muted end" aria-hidden="true">Bye</span>' : ''}<span></span></div>`
    + `<ol>${rows.slice(0, nP).join('')}</ol>`
    + (rows.length > nP ? `<p class="cut sm">Playoff threshold</p><ol start="${nP + 1}">${rows.slice(nP).join('')}</ol>` : '');
}

// another game's result, named by the team closer to team i in the standings ("X win" / "Y loss")
function resultName(S, i, w, l) {
  const wp = j => (S.base.G[j] ? S.base.W[j] / S.base.G[j] : 0);
  const gap = j => Math.abs(wp(j) - wp(i));
  return gap(w) <= gap(l) ? [nameOf(S.ids[w]), 'win'] : [nameOf(S.ids[l]), 'loss'];
}
// a team's own result is just "Win" or "Loss" (or its median result) on its own card, whoever's card it is: the card
// already says whose it is
const own = s => [null, s];
// A result is [team, outcome], or a plain label ("Best case"). As text the two are joined so the outcome never wraps
// alone. As markup the outcome after a team's name takes the secondary colour, same size and weight; an outcome that
// stands alone (a team's own "Win") is the whole label and keeps the primary colour.
const resultText = r => (typeof r === 'string' ? r : r[0] ? `${r[0]}\u00a0${r[1]}` : r[1]);
const resultHtml = r => (typeof r === 'string' || !r[0] ? esc(resultText(r)) : `${esc(r[0])}\u00a0<span class="muted">${esc(r[1])}</span>`);
const BEAT = 'Beat median', BELOW = 'Below median';
// P(team i reaches stake k) with this week's results fixed: games are fixed in a separate simulation, this team's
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
      if (reached(M.S, sim, s, i, k)) hit++;
    }
    M.forced.set(key, tot ? hit / tot : null);
  }
  return M.forced.get(key);
}

// the open team's card: finish odds, the races still open (pick one), the settled ones, then the picked race's
// "odds if" list and its clinch / elimination scenarios
function teamCard(M, i) {
  const { S, sim } = M;
  const nP = S.rules.nPlayoff, nB = S.rules.nBye || 0;
  const t = sim.teams[i];
  // finishing spot: each playoff seed, then out, then last (when last place is not itself a playoff spot); Out and Last
  // only when they can still happen. The chart is scaled to this team's tallest column.
  const hasLast = S.n - 1 > nP, pLast = t.rank[S.n - 1];
  const cols = [];
  for (let r = 0; r < nP; r++) cols.push([ord(r + 1), t.rank[r]]);
  if (1 - t.pPlayoff - (hasLast ? pLast : 0) >= 0.005) cols.push(['Out', 1 - t.pPlayoff - (hasLast ? pLast : 0)]);
  if (hasLast && pLast >= 0.005) cols.push(['Last', pLast]);
  const mx = Math.max(...cols.map(c => c[1]), 1e-9);
  const on = p => p >= 0.005;
  let html = `<div class="detail"><h3 class="sr-only">${esc(nameOf(S.ids[i]))}</h3><div class="sec"><h4 class="sm muted">Finish odds</h4>`
    + `<ol class="fin${cols.length > 8 ? ' many' : ''}" data-g="fm:${esc(S.ids[i])}" style="--max:${(100 * mx).toFixed(1)}" aria-hidden="true">`
    + cols.map(([lab, p]) => `<li>${on(p) ? `<span class="fig">${Math.round(100 * p)}<span class="u">%</span></span><i class="col" data-g="f:${esc(S.ids[i])}:${lab}" style="--v:${(100 * p).toFixed(1)}"></i>` : ''}</li>`).join('') + '</ol>'
    + '<ol class="fin-x sm">' + cols.map(([lab, p]) => `<li${on(p) ? '' : ' class="muted"'}>${lab}<span class="sr-only"> ${on(p) ? Math.round(100 * p) + '%' : p > 0 ? '&lt;1%' : '0%'}</span></li>`).join('') + '</ol></div>';

  // everything this team can still play for (playoffs, division, bye, #1 seed, last place); pick which one the rest of the
  // card is about. Each stake is "finish within k" or k = DIV, win the division (p); label: its name; odds: "Playoff odds
  // if"; inT / outT: the scenario titles. Last place is k = n - 1 (finish anywhere but last), shown the other way round
  // (inv): the chance of finishing last.
  const mk = (id, k, label, odds, spot, race, p) => ({ id, k, label, odds, p, inT: `Clinch ${spot} with`, outT: `Eliminated from ${race} contention with` });
  const stakes = [mk('playoffs', nP, 'Playoffs', 'Playoff', 'a playoff spot', 'playoff', t.pPlayoff)];
  // division winners are seeded first, so with as many divisions as playoff spots the division is the playoff race, and
  // with as many as byes it is the bye race: then that race is shown once, as Playoffs, or as Division
  const nD = S.nDiv;
  const hasDiv = S.useDiv && S.div[i] >= 0 && nD !== nP;
  if (hasDiv) stakes.push(mk('div', DIV, 'Division', 'Division', 'the division', 'division', t.pDiv));
  if (nB > 1 && !(hasDiv && nD === nB)) stakes.push(mk('bye', nB, 'Bye', 'Bye', 'a bye', 'bye', t.pBye));
  if (nP > 1) stakes.push(mk('first', 1, '#1 seed', '#1 seed', 'the #1 seed', '#1 seed', t.pFirst));
  if (hasLast) stakes.push({ id: 'last', k: S.n - 1, label: 'Last place', odds: 'Last place', p: 1 - pLast, inv: true,
    inT: 'Safe from last place with', outT: 'Guaranteed last place with' });
  const all = stakes.map(st => ({ ...st, e: exact(M, i, st.k) }));
  // a race is in the picker while it is still open, and not when the team's side of it never happens in the simulation
  // (only a tiebreak it can't realistically win keeps it alive)
  const isOpen = st => !(st.e ? st.e.clinched || st.e.eliminated : st.p >= 0.9995) && st.p > 0.0005;
  const open = all.filter(isOpen), closed = all.filter(st => !isOpen(st));
  // the one you picked last, else the first that is still a real question
  const stake = open.find(st => st.id === stakePick) || open.find(st => st.p > 0.01 && st.p < 0.99) || open[0] || null;
  const chance = st => esc(pct(st.inv ? 1 - st.p : st.p));
  // a closed race in one word: In or Out, Safe or Guaranteed for last place. One the simulation never (or always) lands
  // without it being certain keeps its <1% or >99%.
  const state = st => (st.e && st.e.clinched ? (st.inv ? 'Safe' : 'In') : st.e && st.e.eliminated ? (st.inv ? 'Guaranteed' : 'Out') : pct(st.inv ? 1 - st.p : st.p));
  html += '<div class="races">';
  if (open.length > 1) html += `<div class="seg" data-n="${open.length}" role="group" aria-label="Races">` + open.map(st => `<button class="race" type="button" data-stake="${st.id}" data-k="race-${st.id}" aria-pressed="${st === stake}">`
    + `<span class="sm">${st.label}</span><span class="fig-lg">${chance(st)}</span></button>`).join('') + '</div>';
  else if (stake) html += `<p class="race one"><span class="sm">${stake.label}</span><span class="fig-lg">${chance(stake)}</span></p>`;
  if (closed.length) html += '<ul class="settled">' + closed.map(st => { const w = state(st); return `<li><span class="sm muted">${st.label}</span><span class="fig${w === 'Out' ? ' off' : ''}">${esc(w)}</span></li>`; }).join('') + '</ul>';
  html += '</div>';

  const sc = stake ? stake.e : null;
  if (stake && S.curG.length) {
    const k = stake.k;
    const openIdx = S.curG.map((x, gi) => gi).filter(gi => !S.curG[gi].final);
    // a result is [key, bit]: key = game index (bit 1 = side a wins) or MED (bit 1 = this team beats the median).
    // Exact In/Out when every result combination meeting all of them is settled, else the simulated share.
    const settled = cons => {
      if (!sc) return null;
      let every = null;
      for (let c = 0; c < sc.status.length; c++) {
        if (!cons.every(([key, bit]) => ((c >> (key === MED ? openIdx.length : openIdx.indexOf(key))) & 1) === bit)) continue;
        const st = sc.status[c];
        if (every === null) every = st; else if (every !== st) return null;
      }
      return every === 1 ? 'In' : every === -1 ? 'Out' : null;
    };
    const holds = (cons, m, med) => cons.every(([key, bit]) => (key === MED ? (med >> i) & 1 : (m >> key) & 1) === bit);
    const cond = cons => conditional(S, sim, i, k, (m, med) => holds(cons, m, med));
    const flip = cons => cons.map(([key, bit]) => [key, 1 - bit]);
    // what a row shows: the chance after those results, [text, bar %]: settled (In / Out, or Safe / Guaranteed for last
    // place, where the bar is the chance of finishing last) or the simulated chance
    const after = (cons, p) => {
      const s = settled(cons);
      if (s) return stake.inv ? (s === 'In' ? ['Safe', 0] : ['Guaranteed', 100]) : (s === 'In' ? ['In', 100] : ['Out', 0]);
      if (p == null) return null;
      const q = stake.inv ? 1 - p : p;
      return [pct(q), 100 * q];
    };
    // the games that matter this week: { r: the result that helps, y / n: odds if it happens / if not, and both names }
    const games = [];
    const g = S.curG.findIndex(x => x.a === i || x.b === i);
    if (g >= 0 && !S.curG[g].final) {
      const r = [g, S.curG[g].a === i ? 1 : 0];
      const y = cond([r]), n = cond(flip([r]));
      if (y && n) games.push({ r, y: y.p, n: n.p, good: own('Win'), bad: own('Loss'), own: true });
    }
    if (S.rules.median) {
      const y = cond([[MED, 1]]), n = cond([[MED, 0]]);
      if (y && n && Math.abs(y.p - n.p) >= 0.01) games.push({ r: [MED, 1], y: y.p, n: n.p, good: own(BEAT), bad: own(BELOW), own: true });
    }
    rooting(S, sim, i, k).filter(r => !r.mine && r.pA != null && r.pB != null && Math.abs(r.pA - r.pB) >= 0.01)
      .sort((x, y) => Math.abs(y.pA - y.pB) - Math.abs(x.pA - x.pB)).slice(0, 4).forEach(r => {
        const bit = r.pA >= r.pB ? 1 : 0, G = S.curG[r.gi], [w, l] = bit ? [G.a, G.b] : [G.b, G.a];
        games.push({ r: [r.gi, bit], y: bit ? r.pA : r.pB, n: bit ? r.pB : r.pA, good: resultName(S, i, w, l), bad: resultName(S, i, l, w) });
      });
    // one row per game: whichever result moves the odds more (an exact In / Out counts most), and the chance after it
    const rows = games.map(x => {
      const ys = settled([x.r]), ns = settled(flip([x.r]));
      const sy = ys ? 2 : Math.abs(x.y - stake.p), sn = ns ? 2 : Math.abs(x.n - stake.p);
      return { ...x, s: Math.max(sy, sn), row: sy >= sn ? [x.good, [x.r], x.y] : [x.bad, flip([x.r]), x.n] };
    });
    const shown = rows.filter(x => x.own).concat(rows.filter(x => !x.own).sort((a, b) => b.s - a.s));
    // is the team better or worse off after it than it is now (the race's chance in the picker)? 2 points or more
    // either way counts, and so does a result that settles the race; for last place a lower chance is the better one
    const now = Math.round(100 * (stake.inv ? 1 - stake.p : stake.p));
    const dir = v => {
      if (v[0] === 'In' || v[0] === 'Safe') return 'up';
      if (v[0] === 'Out' || v[0] === 'Guaranteed') return 'down';
      const d = Math.round(v[1]) - now;
      return Math.abs(d) < 2 ? 'same' : (d > 0) !== !!stake.inv ? 'up' : 'down';
    };
    const line = (lab, v, cls = '') => `<li class="if${cls}" data-dir="${dir(v)}"><span class="if-l">${resultHtml(lab)}</span>`
      + `<span class="meter" aria-hidden="true"><i data-g="m:${esc(S.ids[i])}:${stake.id}:${esc(resultText(lab))}" style="--v:${v[1].toFixed(1)}"${ends(v[1])}></i></span><span class="fig">${esc(v[0])}</span></li>`;
    if (shown.length) {
      html += `<div class="sec"><h4 class="sm muted">${esc(stake.odds)} odds if</h4><ul class="ifs">` + shown.map(x => line(x.row[0], after(x.row[1], x.row[2]))).join('');
      // every listed game going this team's way, or every one against it (simulated with those results fixed)
      if (shown.length > 1) {
        const best = shown.map(x => x.r), worst = flip(best);
        html += [['Best case', after(best, forced(M, i, k, best))], ['Worst case', after(worst, forced(M, i, k, worst))]].filter(x => x[1])
          .map((x, n) => line(x[0], x[1], n ? '' : ' gap')).join('');
      }
      html += '</ul></div>';
    }
    if (sc) html += scenarioHtml(M, i, k, sc, stake);
  }
  return html + '</div>';
}

function scenarioHtml(M, i, k, sc, st) {
  const { S, sim } = M;
  const openIdx = S.curG.map((g, gi) => gi).filter(gi => !S.curG[gi].final);
  // [text, 0 for the team's own game (listed first) or 1]
  const lit = ({ v, bit }) => {
    const L = sc.vars[v];
    if (L.median) return [own(bit ? BEAT : BELOW), 1];
    const winner = bit ? L.a : L.b, loser = bit ? L.b : L.a;
    if (String(winner) === String(S.ids[i])) return [own('Win'), 0];
    if (String(loser) === String(S.ids[i])) return [own('Loss'), 0];
    return [resultName(S, i, S.ix.get(String(winner)), S.ix.get(String(loser))), 1];
  };
  const term = t => t.map(lit).sort((a, b) => a[1] - b[1]).map(x => resultHtml(x[0])).join('<span class="plus">+</span>');
  const titles = [st.inT, st.outT, sc.final ? 'Comes down to tiebreaker' : null];
  const block = (title, terms, withP) => {
    if (!title || !terms.length || terms.some(t => !t.length)) return '';
    return `<div class="sec"><h4 class="sm muted">${esc(title)}</h4><ul class="combos${withP ? ' odds' : ''}">` + terms.slice(0, 6).map(t => {
      if (!withP) return `<li class="combo">${term(t)}</li>`;
      const p = termProb(S, sim, i, k, t, openIdx.length, openIdx);
      return `<li class="combo-row"><span class="combo">${term(t)}</span><span class="fig">${p ? esc(pct(st.inv ? 1 - p.p : p.p)) : ''}</span></li>`;
    }).join('') + '</ul></div>';
  };
  return block(titles[0], sc.inTerms, false) + block(titles[1], sc.outTerms, false) + block(titles[2], sc.openTerms, true);
}

// ------------------------------------------------------------------------------------------- shell
// A background refresh rebuilds the view. A bar, marker, meter or chart column that is still the same one ([data-g]: same
// game, same team and row) and has a new value glides there from where it was: its custom properties start at the old
// values and the stylesheet transitions them (nothing under reduced motion, so it snaps). New and unchanged ones don't
// move, and the first render, tab switches and taps draw in instead (body.anim).
const GLIDE = ['--a', '--p', '--v', '--max'];
function glideFrom() {
  const from = new Map();
  for (const el of document.querySelectorAll('[data-g]')) {
    const cs = getComputedStyle(el);                       // where it is now, also part-way through a glide
    from.set(el.dataset.g, GLIDE.map(p => (el.style.getPropertyValue(p) ? cs.getPropertyValue(p).trim() : '')));
  }
  return from;
}
function glide(from) {
  const moves = [];
  for (const el of document.querySelectorAll('[data-g]')) {
    const was = from.get(el.dataset.g);
    if (!was) continue;
    GLIDE.forEach((p, k) => {
      const now = el.style.getPropertyValue(p);
      if (was[k] && now && Math.abs(was[k] - now) > 0.005) { moves.push([el, p, now]); el.style.setProperty(p, was[k]); }
    });
  }
  if (!moves.length) return;
  void document.body.offsetWidth;                          // the old values become the style to move from
  for (const [el, p, now] of moves) el.style.setProperty(p, now);
}

const tabsEl = $('tabs');
function render() {
  const from = animate ? null : glideFrom();
  document.body.classList.toggle('anim', animate);
  animate = false;
  // the views are rebuilt; keyboard focus goes back to the same control afterwards
  const held = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.k : null;
  $('league').hidden = !view.name;
  $('league').innerHTML = view.name ? `${name(view.name)}<span>Week ${esc(view.week)}</span>` : '';
  $('live').hidden = !view.live;
  $('refresh').setAttribute('aria-disabled', !!view.busy || !config.leagueId);
  if (asked && view.busy) { sawBusy = true; $('status').textContent = 'Refreshing'; }
  else if (asked && sawBusy) { $('status').textContent = view.error ? '' : 'Updated'; asked = sawBusy = false; }
  $('error').hidden = !view.error; $('error').textContent = view.error || '';
  $('setup').hidden = !!config.leagueId;
  const res = view.results || [];
  const needPick = res.length > 0 && view.myTeamId == null;
  $('pick').hidden = !needPick;
  if (needPick) $('team').innerHTML = '<option value="">Your team…</option>' + (view.teams || []).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  // a league is set and there is nothing to show yet: still loading, or no games this week
  const blank = !!config.leagueId && !res.length && !view.error;
  $('empty').hidden = !blank;
  $('empty').textContent = blank ? (view.updatedAt && !view.busy ? 'No games this week' : 'Loading') : '';
  const hasPo = !!(season && season.teams && !season.error);
  tabsEl.hidden = !hasPo;
  if (!hasPo) tab = 'matchup';
  for (const b of tabsEl.children) { const sel = b.dataset.tab === tab; b.setAttribute('aria-selected', sel); b.tabIndex = sel ? 0 : -1; }
  // This week is a tab panel only while there are tabs
  const wk = $('weekView');
  if (hasPo) { wk.setAttribute('role', 'tabpanel'); wk.setAttribute('aria-labelledby', 'tab-week'); }
  else { wk.removeAttribute('role'); wk.removeAttribute('aria-labelledby'); }
  wk.hidden = tab !== 'matchup';
  $('seasonView').hidden = tab !== 'playoffs';
  if (tab === 'matchup') renderWeek(); else renderSeason();
  if (from) glide(from);
  if (held && (!document.activeElement || document.activeElement.dataset.k !== held)) {
    const el = document.querySelector(`[data-k="${CSS.escape(held)}"]`);
    if (el) el.focus({ preventScroll: true });
  }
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
function setTab(t, focus) {
  tab = t;
  chrome.storage.local.set({ uiTab: tab });
  animate = true;
  render();
  scrollTo(0, 0);
  if (focus) tabsEl.querySelector('[aria-selected="true"]').focus();
}
tabsEl.addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (b) setTab(b.dataset.tab);
});
// arrow keys, Home and End move between the tabs and switch to the one they land on
tabsEl.addEventListener('keydown', e => {
  const tabs = [...tabsEl.children], at = tabs.indexOf(document.activeElement), n = tabs.length;
  const to = at < 0 ? null : { ArrowRight: (at + 1) % n, ArrowLeft: (at + n - 1) % n, Home: 0, End: n - 1 }[e.key];
  if (to == null) return;
  e.preventDefault();
  setTab(tabs[to].dataset.tab, true);
});
$('seasonView').addEventListener('click', e => {
  const s = e.target.closest('button[data-stake]');
  if (s) {
    stakePick = s.dataset.stake;
    chrome.storage.local.set({ uiStake: stakePick });
    animate = true;
    render();
    return;
  }
  const r = e.target.closest('button[data-id]');
  if (!r) return;
  // a team's row opens its card in place; the open team's row closes it
  if (cardOpen && String(selected) === r.dataset.id) cardOpen = false; else { selected = r.dataset.id; cardOpen = true; }
  animate = true;
  render();
  // the card above may just have closed and moved this row: keep it on screen, under the pinned header
  const now = $('seasonView').querySelector(`button[data-k="${CSS.escape(r.dataset.k)}"]`);
  if (now) now.scrollIntoView({ block: 'nearest' });
});
$('refresh').addEventListener('click', e => {
  const b = e.currentTarget;
  if (b.getAttribute('aria-disabled') === 'true') return;
  b.classList.remove('spin'); void b.offsetWidth; b.classList.add('spin');
  asked = true;
  chrome.runtime.sendMessage({ type: 'gwcRefresh' });
});
$('team').addEventListener('change', e => { if (e.target.value) chrome.runtime.sendMessage({ type: 'gwcSetMyTeam', teamId: Number(e.target.value) }); });
$('sleeperForm').addEventListener('submit', e => {
  e.preventDefault();
  const id = $('sleeperId').value.trim();
  if (/^\d{6,}$/.test(id)) chrome.runtime.sendMessage({ type: 'gwcUseSleeper', leagueId: id });
});
load();
chrome.runtime.sendMessage({ type: 'gwcRefresh' });
