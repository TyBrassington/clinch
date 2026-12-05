// Runs on sleeper.com league pages. Tells the extension which league you have open (Sleeper's data is public).
(() => {
  if (window.__gwcSleeper) return; window.__gwcSleeper = true;
  let last = null;
  function register() {
    const m = location.pathname.match(/\/leagues\/(\d{6,})/);
    if (!m || m[1] === last) return;
    last = m[1];
    chrome.runtime.sendMessage({ type: 'gwcRegister', platform: 'sleeper', leagueId: m[1] }, () => void chrome.runtime.lastError);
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
  setInterval(register, 3000);
})();
