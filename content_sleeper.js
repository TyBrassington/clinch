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
  register();
  setInterval(register, 3000);
})();
