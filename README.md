# Roblox Trend Finder

Finds Roblox niches that are growing before they fill up with copies. Every 30 minutes a GitHub Action reads Roblox's charts and the live player counts of every tracked game and saves a snapshot. Each game gets tagged with its core loop, and each niche gets an opportunity score. The results go to a passphrase-protected dashboard on GitHub Pages.

- **Niches**: games grouped by the loop players repeat (e.g. base-steal tycoon, ragdoll crash physics), which is finer than Roblox's genres. Each niche is scored on momentum, demand, quality gap and openness, and gets a stage: early wave, heating up, steady, crowded or cooling.
- **Breakouts**: games under 60 days old that are taking off.
- **Clone families**: name templates like "Steal a ___" or "___ for Animals", plus copies the AI spots, so you can see when a format is being farmed.
- **Opportunity briefs**: an AI write-up for the top niches: what the leaders share, where they're probably weak, what a better version would add, and MVP scope.

Roblox only reports the present, so all history comes from this collector. Growth numbers firm up after about a week of running.

## Setup

1. **Secrets.** In the repo, open Settings → Secrets and variables → Actions → New repository secret:
   - `TEAM_PASSPHRASE` (required): what your team types to open the dashboard. Use 12+ characters.
   - `ANTHROPIC_API_KEY` (optional): turns on niche tagging, AI clone detection and briefs. Without it, niches fall back to Roblox's genre/subgenre.
2. **Pages.** Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. **First run.** Actions → *Collect and publish* → Run workflow, and tick *Run the extra-device and search sweeps now*. After that it runs every 30 minutes on its own.
4. **Share.** Send your team the Pages URL (`https://senko3141.github.io/roblox-trend-finder/`) and the passphrase.

The Pages site is public even though the repo is private. That's why the data is published as AES-256-GCM ciphertext and only the passphrase unlocks it. The raw snapshots stay on the private `data` branch.

## Local development

```bash
npm install
npm run demo     # synthetic history from a real chart snapshot (fixtures/), mock AI
npm run dev      # http://localhost:5173
npm test
```

To look at real data locally, pull the data branch and analyze it:

```bash
git clone --branch data --single-branch https://github.com/Senko3141/roblox-trend-finder.git data
npm run analyze -- --no-ai
npm run publish-payload -- --plain   # writes web/public/payload.json (gitignored, local only)
npm run dev
```

`npm run local` runs collect → analyze → publish from your own machine into `./data`, which is handy for testing a change to the collector.

## How it works

```
GitHub Action (every 30 min, ubuntu-slim)
  collector   charts (every run) + other devices/countries (every 6h) + a few keyword searches (every run)
              → listed games recorded straight from the listings; new, unlisted or stale games
                through Roblox's games API (~10 requests/min allowed, so it's paced and prioritized)
              → data/polls/<day>/<time>.json.gz
  analyzer    daily rollups → per-game growth → AI tagging (new/changed games only)
              → clone families → niche scores → AI briefs (top niches, daily) → payload
  publish     payload → encrypted with TEAM_PASSPHRASE → web/public/payload.enc.json
  data branch force-pushed as a single commit, so history never piles up in git
  Pages       Vite + React dashboard + encrypted payload
```

| Path | What's there |
|---|---|
| `src/shared/config.ts` | Every knob: polling tiers, discovery combos, search keywords, score weights, AI models and budgets |
| `src/collector/` | Roblox API adapters (`roblox.ts`), discovery, tiered polling |
| `src/analyzer/` | Metrics, clone families, niche scoring, AI tagging and briefs, payload |
| `src/storage/` | Data-directory layout and daily rollups |
| `web/` | The dashboard |
| `scripts/data-branch.sh` | Pulls and pushes the `data` branch in CI |

### Scores

Opportunity is a weighted sum of four percentiles among ranked niches (those with 500+ players):

- **Momentum** (0.35): 7-day growth (24-hour when history is short), the share of players in games under 60 days old, and placements on Up-and-Coming and Top Trending.
- **Demand** (0.20): current players, on a log scale.
- **Quality gap** (0.20): low like ratios and favorites per 1k visits among the top 5 games.
- **Openness** (0.25): the inverse of saturation, from active game count, new entrants in 14 days, and clone share.

Change the weights in `config.ts`; the dashboard shows them.

## When something breaks

- **"Roblox API shape changed"**: the explore and search APIs behind roblox.com/charts are undocumented and can change without notice. The adapters are in `src/collector/roblox.ts`, and every response is validated there. Other sources keep working when one fails.
- **429s in the log**: normal. Roblox's games endpoint allows roughly 10 requests a minute, and the collector slows down per host when it's told to. The `per host` line at the end of each run shows request counts, 429s and the pacing it settled on.
- **403s or every request failing**: if Roblox blocks GitHub's runners outright, set the repository variable `ROBLOX_DOMAIN` to a proxy domain that mirrors Roblox's subdomains (e.g. `roproxy.com`).
- **Jobs hit the 15-minute cap**: lower `maxGamesPerRun` or the discovery combos in `config.ts`, or set the repository variable `RUNNER` to `ubuntu-latest`.
- **Dashboard says the data is old**: check the Actions tab. Scheduled runs can be delayed at busy times.

## Limits

No Roblox API exposes revenue, retention, demographics or review text. Revenue and "what players dislike" can only be inferred, and the briefs say so. Sponsored chart slots are recorded but never counted as a signal. A high score means demand is moving and the field is thin. It doesn't mean your version will win.
