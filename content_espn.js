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
