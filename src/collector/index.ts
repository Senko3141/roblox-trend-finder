// Collector entry point: discover → snapshot → store. Runs every 30 minutes in GitHub Actions.
//
//   npm run collect                     normal run
//   npm run collect -- --full           force the other-devices/countries sweep now
//   npm run collect -- --quick          primary charts + snapshot only
//   npm run collect -- --data <dir>     use another data directory (default ./data)
//
// Every phase has a time budget, so a run always finishes and saves what it got, even when
// Roblox is rate-limiting hard.

import { CONFIG } from '../shared/config';
import type { PollFile } from '../shared/types';
import { dataDirFromArgs, Store } from '../storage/store';
import { discover } from './discover';
import { RobloxHttp } from './http';
import { snapshot } from './snapshot';

const log = (m: string) => console.log(m);

async function main() {
  const argv = process.argv.slice(2);
  const store = new Store(dataDirFromArgs());
  const started = Date.now();
  const now = new Date();
  const state = await store.readState();
  const registry = await store.readRegistry();
  const http = new RobloxHttp({
    minGapMs: CONFIG.http.minGapMs,
    maxGapMs: CONFIG.http.maxGapMs,
    perHostConcurrency: CONFIG.http.perHostConcurrency,
    maxRetries: CONFIG.http.maxRetries,
    timeoutMs: CONFIG.http.timeoutMs,
    domain: process.env.ROBLOX_DOMAIN || 'roblox.com',
    log,
  });

  log(`[collect] data=${store.root} known games=${Object.keys(registry).length}`);
  http.setDeadline(started + CONFIG.http.discoveryBudgetMs);
  const disc = await discover(http, state, now, log, { force: argv.includes('--full'), quick: argv.includes('--quick') });
  log(`[collect] discovery done: ${disc.found.size} games (${((Date.now() - started) / 1000).toFixed(0)}s elapsed)`);

  http.setDeadline(started + CONFIG.http.totalBudgetMs);
  const snap = await snapshot(http, registry, disc.found, now, log);

  const errors = [...disc.errors, ...http.notes];
  if (snap.rows.length) {
    const poll: PollFile = { t: now.toISOString(), rows: snap.rows, charts: disc.charts, sponsored: disc.sponsored };
    await store.writePoll(poll);
  }
  await store.writeRegistry(registry);

  state.runs += 1;
  state.lastRunAt = now.toISOString();
  if (disc.ranExtra) state.lastExtraDiscoveryAt = now.toISOString();
  if (disc.searched.length) state.lastSearchAt = now.toISOString();
  state.searchCursor = disc.searchCursor;
  state.lastRun = {
    at: now.toISOString(),
    durationMs: Date.now() - started,
    ...http.stats,
    hosts: http.hostSummary(),
    discovered: disc.found.size,
    newGames: snap.newGames,
    polled: snap.rows.length,
    errors,
  };
  await store.writeState(state);

  log(
    `[collect] done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${snap.rows.length} games recorded ` +
      `(${snap.fromListings} from listings, ${snap.fromApi}/${snap.due} via the games API), new=${snap.newGames} ` +
      `requests=${http.stats.requests} retries=${http.stats.retries} 429s=${http.stats.rateLimited} timeouts=${http.stats.timeouts}`,
  );
  log(`[collect] per host: ${http.hostSummary()}`);
  for (const e of errors) console.warn(`[collect] warning: ${e}`);

  // Fail the job only when nothing useful came back, so a flaky endpoint doesn't stop history building.
  if (!snap.rows.length) {
    console.error('[collect] no snapshot rows were collected');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
