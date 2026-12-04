# Clinch

<a href="https://github.com/TyBrassington/clinch/releases"><img src="https://img.shields.io/github/downloads/TyBrassington/clinch/total?style=for-the-badge&color=2a78d6&logo=googlechrome&logoColor=white" alt="Downloads" height="36"></a>

Clinch is a Chrome extension that shows your live fantasy football win probability next to ESPN's or Sleeper's own number, plus your playoff odds and exactly what it takes to clinch.

<img src="docs/images/clinch-panel.png" alt="The Clinch side panel: the Matchup tab and the Playoffs tab" width="720">

> **The Chrome Web Store listing is under review.** Until it's approved, you can install Clinch from this page. It takes about a minute.

## Install

1. Download `clinch.zip` from the [Releases page](https://github.com/TyBrassington/clinch/releases) and unzip it. (Or click the green **Code** button, then **Download ZIP**, and unzip that.)

   <img src="docs/images/install-1-download.png" alt="clinch.zip on the Releases page" width="720">

2. In Chrome, type `chrome://extensions` into the address bar and press Enter.

3. Turn on **Developer mode** (top right).

   <img src="docs/images/install-3-developer-mode.png" alt="The Developer mode switch at the top right of chrome://extensions" width="720">

4. Click **Load unpacked** and choose the unzipped `clinch` folder. (If you used Download ZIP, the folder is called `clinch-main`.)

   <img src="docs/images/install-4-load-unpacked.png" alt="The Load unpacked button" width="720">

5. Click the puzzle-piece icon in Chrome's toolbar and pin Clinch, so its icon stays in view.

6. Open your league on fantasy.espn.com or sleeper.com and click the Clinch icon. The side panel opens and follows whichever league you have open. In a Sleeper league, pick your team from the list the first time.

   <img src="docs/images/install-6-open-panel.png" alt="An ESPN league page with the Clinch side panel open" width="720">

**Private ESPN league?** Stay logged in to ESPN in the same Chrome window. Clinch reads your league with your own login.

**Not on sleeper.com?** Type your Sleeper league ID into the box in the panel and click **Go**. The league ID is the long number in your league's address on sleeper.com (`sleeper.com/leagues/123456789012345678/...`).

<img src="docs/images/panel-setup.png" alt="The Sleeper league ID box in the panel" width="400">

## Updating

1. Download the new `clinch.zip` and unzip it.
2. Replace your old `clinch` folder with the new one, in the same place.
3. Go to `chrome://extensions` and click the reload arrow on the Clinch card.

<img src="docs/images/update-reload.png" alt="The reload arrow on the Clinch card" width="720">

## What you get

**Matchup tab**

- Your live win probability, with ESPN's or Sleeper's own number next to it (the small tick on the bar).
- Points so far and projected final scores, for your matchup and every other one in your league.
- The number on the Clinch icon is your win chance. It updates every minute while games are on.

**Playoffs tab** (during the regular season)

- Every team's odds to make the playoffs, get a bye and take the #1 seed. "In" and "Out" mean it's settled.
- Ties in the standings follow your league's tiebreakers: points for on Sleeper, and your league's order on ESPN (points for or head-to-head first, then division record, points against and a coin flip), seeded one team at a time as ESPN does. A points-for lead settles a tie only once it can't be overturned: when the games are over, or when the gap is bigger than any swing in three seasons of league data.
- Tap any team to see where it can finish and its odds in each race, including **last place** for leagues with a last-place punishment. "Safe" and "Last" mean it's settled.
- **"… odds if…"**: the results this week that matter most, and how much each one moves the odds (+ or −). **Best case** and **Worst case** are every listed game going the team's way, or every one going against it.
- **"Clinch … with"** and **"Eliminated from … contention with"** (for last place, **"Safe from last place with"** and **"Locked into last place with"**): the exact results that settle it this week.

<img src="docs/images/panel-clinch-card.png" alt="A team card: #1 seed odds if each result happens, and the results that clinch the #1 seed" width="400">

Clinch works with ESPN and Sleeper leagues. Yahoo, IDP and best-ball leagues aren't supported.

## How accurate is it?

We tested Clinch on 241 public Sleeper leagues from the 2025 season (17,690 matchups) that were held out from development. Its log loss (a standard score for probability forecasts, where lower is better) was lower than ESPN's, Sleeper's and Yahoo's formulas both before kickoff (0.584 vs 0.617, 0.593 and 0.589) and during games (0.370 vs 0.399, 0.388 and 0.386). When ESPN's formula said about 70%, the favourite won 89% of the time; when ours said about 70%, 67%. The three apps' numbers come from our own reimplementation of each app's formula on the same projections, not from their screens.

## Privacy

- Clinch is read-only. It never changes anything in your league.
- It reads your league from ESPN's fantasy API (with your own ESPN login) or from Sleeper's public API, and live NFL scores and game clocks from ESPN's public NFL scoreboard.
- On ESPN and Sleeper league pages it only checks which league you have open. On ESPN it also reads your ESPN member ID, so it can tell which team is yours.
- Everything stays in your browser. There's no Clinch server, no account and no tracking.

## License

Clinch is released under the [MIT License](LICENSE).

The panel uses the Barlow fonts by The Barlow Project Authors, under the SIL Open Font License 1.1 ([fonts/OFL.txt](fonts/OFL.txt)).

## For developers

The tests need Node 18 or newer:

```
node test/playoffs.test.mjs        # clinch and elimination calls agree with the simulation
node test/parity.test.mjs          # the JavaScript model matches the original Python model
node test/scoring.test.mjs         # fantasy scoring matches the original Python scorer
node test/espn_adapter.test.mjs    # needs saved ESPN payloads, see the top of the file
```

`node test/sleeper_live.mjs <leagueId>` and `node test/background_smoke.mjs <leagueId>` run against the live Sleeper API with any league ID. `tools/build-zip.sh` builds `dist/clinch.zip` for a release.
