// Collector entry point: discover → snapshot → store. Runs every 30 minutes in GitHub Actions.
//
//   npm run collect                     normal run (extra discovery/search when due)
//   npm run collect -- --full           force extra discovery and search sweeps now
//   npm run collect -- --quick          primary charts + snapshot only
//   npm run collect -- --data <dir>     use another data directory (default ./data)

import { CONFIG } from '../shared/config';
import type { PollFile } from '../shared/types';
import { dataDirFromArgs, Store } from '../storage/store';
import { discover } from './discover';
import { RobloxHttp } from './http';
import { pickDue, snapshot } from './snapshot';

async function main() {
  const argv = process.argv.slice(2);
  const store = new Store(dataDirFromArgs());
  const started = Date.now();
  const now = new Date();
  const state = await store.readState();
  const registry = await store.readRegistry();
  const http = new RobloxHttp({
    concurrency: CONFIG.http.concurrency,
    minDelayMs: CONFIG.http.minDelayMs,
    maxRetries: CONFIG.http.maxRetries,
    domain: process.env.ROBLOX_DOMAIN || 'roblox.com',
  });

  console.log(`[collect] data=${store.root} known games=${Object.keys(registry).length}`);
  const disc = await discover(http, state, now, started + CONFIG.http.discoveryBudgetMs, {
    force: argv.includes('--full'),
    quick: argv.includes('--quick'),
  });
  const chartsCount = Object.values(disc.charts).reduce((n, ids) => n + ids.length, 0);
  console.log(
    `[collect] discovery: ${disc.found.size} games (${chartsCount} chart placements), extra=${disc.ranExtra} search=${disc.ranSearch}`,
  );

  const due = pickDue(registry, now, disc.found);
  console.log(`[collect] polling ${due.length} games`);
  const snap = due.length ? await snapshot(http, registry, due, disc.found, now) : { rows: [], newGames: 0, errors: [] };

  const errors = [...disc.errors, ...snap.errors];
  if (snap.rows.length) {
    const poll: PollFile = { t: now.toISOString(), rows: snap.rows, charts: disc.charts, sponsored: disc.sponsored };
    await store.writePoll(poll);
  }
  await store.writeRegistry(registry);

  state.runs += 1;
  state.lastRunAt = now.toISOString();
  if (disc.ranExtra) state.lastExtraDiscoveryAt = now.toISOString();
  if (disc.ranSearch) state.lastSearchAt = now.toISOString();
  state.lastRun = {
    at: now.toISOString(),
    durationMs: Date.now() - started,
    ...http.stats,
    discovered: disc.found.size,
    newGames: snap.newGames,
    polled: snap.rows.length,
    errors,
  };
  await store.writeState(state);

  console.log(
    `[collect] done in ${((Date.now() - started) / 1000).toFixed(1)}s: polled=${snap.rows.length} new=${snap.newGames} ` +
      `requests=${http.stats.requests} retries=${http.stats.retries} 429s=${http.stats.rateLimited}`,
  );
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
