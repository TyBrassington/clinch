# Clinch privacy policy

Effective 5 December 2026.

Clinch is a Chrome extension that shows win chances and playoff odds for your ESPN or Sleeper fantasy football league. It is read-only: it never changes anything in your league.

## What Clinch reads

- **Your league:** teams, team and manager names, rosters, schedules, scores and projections.
  - ESPN leagues are read from ESPN's fantasy API. Chrome sends your existing ESPN login with those requests to ESPN, the same way the ESPN page does. Clinch never sees, reads or stores your ESPN password or login token.
  - Sleeper leagues are read from Sleeper's public API.
- **Live NFL scores and game clocks** from ESPN's public NFL scoreboard.
- **Your ESPN member ID**, from ESPN's SWID cookie, so Clinch can tell which team in the league is yours.
- **On ESPN and Sleeper league pages only:**
  - the league ID in the page's address, so the panel follows the league you have open;
  - the fact that you clicked somewhere on the page, so the odds refresh a few seconds later (after a lineup change, say). Clinch never records what or where you clicked.
- **What you enter in Clinch:** a Sleeper league ID, if you type one, and the team you pick as yours.

## Where it goes

- Everything above is stored only in your browser, in Chrome's extension storage.
- Clinch sends requests only to ESPN and Sleeper, and only to read your league and NFL scores.
- There is no Clinch server and no account. Clinch has no analytics, ads or tracking.
- Clinch does not sell or share your data with anyone. It doesn't use it for advertising, or for anything other than showing your league's odds. It doesn't use it to determine creditworthiness or for lending.

Clinch's use of this data complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Deleting your data

Remove Clinch from Chrome, and Chrome deletes everything Clinch stored.

## Changes

If this policy changes, the new version will be posted here with a new effective date.

## Contact

Open an issue at https://github.com/TyBrassington/clinch/issues.

Clinch is not affiliated with or endorsed by ESPN or Sleeper.
