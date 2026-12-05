// Runs on ESPN fantasy football pages. Tells the extension which league you have open, and reads that league
// (read-only, with your own login) when the extension asks. Nothing is sent anywhere except to this extension.
(() => {
  if (window.__gwcEspn) return; window.__gwcEspn = true;
  const swid = () => { const m = document.cookie.match(/(?:^|;\s*)SWID=([^;]+)/); return m ? decodeURIComponent(m[1]) : null; };
  let last = null;
  function register() {
    const qs = new URLSearchParams(location.search);
    const leagueId = qs.get('leagueId');
    if (!leagueId) return;
    const key = `${leagueId}:${qs.get('seasonId') || ''}`;
    if (key === last) return;
    last = key;
    chrome.runtime.sendMessage({ type: 'gwcRegister', platform: 'espn', leagueId, season: qs.get('seasonId') || null, swid: swid() }, () => void chrome.runtime.lastError);
  }
  // a few seconds after your last click on the page (a lineup change, say), ask the extension for a fresh read: at most
  // one every 20 s, and always one after the last click. Only the timing of clicks is used, never what was clicked.
  let pokeT = null, lastPoke = 0;
  addEventListener('click', () => {
    clearTimeout(pokeT);
    pokeT = setTimeout(() => {
      lastPoke = Date.now();
      try { chrome.runtime.sendMessage({ type: 'gwcPoke' }, () => void chrome.runtime.lastError); } catch {}   // extension reloaded
    }, Math.max(3000, lastPoke + 20000 - Date.now()));
  }, { capture: true, passive: true });
  register();
  setInterval(register, 3000);          // ESPN is a single-page app: catch league switches without a reload
  chrome.runtime.onMessage.addListener((msg, sender, send) => {
    if (!msg || msg.type !== 'gwcFetchEspn' || !String(msg.url).startsWith('https://lm-api-reads.fantasy.espn.com/')) return;
    fetch(msg.url, { credentials: 'include' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
      .then(j => send({ ok: true, j, swid: swid() }))
      .catch(e => send({ ok: false, e: String(e) }));
    return true;
  });
})();
