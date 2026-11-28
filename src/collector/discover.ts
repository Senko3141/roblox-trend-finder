// Discovery decides which games exist for us: Roblox's charts (every run for the primary combo,
// every few hours for a few other devices/countries) plus a rotating handful of keyword searches.

import { randomUUID } from 'node:crypto';
import { CONFIG } from '../shared/config';
import type { CollectorState } from '../shared/types';
import { DeadlineError, mapLimit, type RobloxHttp } from './http';
import { getAllSorts, omniSearch, type ChartGame } from './roblox';

export interface Found {
  sources: Set<string>;
  playerCount: number; // live players from the listing
  up: number | null;
  down: number | null;
  name: string;
  charted: boolean;
}

export interface DiscoveryResult {
  found: Map<number, Found>;
  charts: Record<string, number[]>; // primary combo, sponsored removed, rank order
  sponsored: number[];
  ranExtra: boolean;
  searched: string[];
  searchCursor: number;
  errors: string[];
}

const hoursSince = (iso: string | undefined, now: Date) => (iso ? (now.getTime() - Date.parse(iso)) / 3_600_000 : Infinity);
const msg = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 240);

export async function discover(
  http: RobloxHttp,
  state: CollectorState,
  now: Date,
  log: (msg: string) => void,
  opts: { force?: boolean; quick?: boolean } = {},
): Promise<DiscoveryResult> {
  const cfg = CONFIG.discovery;
  const sessionId = randomUUID();
  const found = new Map<number, Found>();
  const errors: string[] = [];
  const add = (g: ChartGame, source: string, charted: boolean) => {
    let f = found.get(g.universeId);
    if (!f) found.set(g.universeId, (f = { sources: new Set(), playerCount: g.playerCount, up: g.up, down: g.down, name: g.name, charted: false }));
    f.sources.add(source);
    f.playerCount = Math.max(f.playerCount, g.playerCount);
    f.up ??= g.up;
    f.down ??= g.down;
    f.charted ||= charted;
  };

  // 1) Primary charts, every run. These ranks are stored with the snapshot.
  const charts: Record<string, number[]> = {};
  const sponsored = new Set<number>();
  let t = Date.now();
  try {
    const sorts = await getAllSorts(http, sessionId, cfg.primary.device, cfg.primary.country);
    for (const s of sorts) {
      charts[s.sortId] = [];
      for (const g of s.games) {
        if (g.isSponsored) {
          sponsored.add(g.universeId); // paid placement: discovered, but never counted as a chart signal
          add(g, `ad:${s.sortId}`, false);
          continue;
        }
        charts[s.sortId].push(g.universeId);
        add(g, `chart:${s.sortId}`, true);
      }
    }
    log(`[collect] charts: ${sorts.length} sorts, ${found.size} games (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  } catch (err) {
    errors.push(`charts (primary): ${msg(err)}`);
    log(`[collect] charts failed: ${msg(err)}`);
  }

  // 2) A few other devices and countries, every few hours.
  let ranExtra = false;
  if (!opts.quick && !http.pastDeadline() && (opts.force || hoursSince(state.lastExtraDiscoveryAt, now) >= cfg.extraEveryHours)) {
    t = Date.now();
    const before = found.size;
    const devices = [cfg.primary.device, ...cfg.extraDevices];
    const combos = devices
      .flatMap((d) => cfg.extraCountries.map((c) => [d, c] as const))
      .filter(([d, c]) => !(d === cfg.primary.device && c === cfg.primary.country));
    let failed = 0;
    let skipped = 0;
    await mapLimit(
      combos,
      async ([device, country]) => {
        try {
          for (const s of await getAllSorts(http, sessionId, device, country)) {
            for (const g of s.games) if (!g.isSponsored) add(g, `chart:${s.sortId}`, true);
          }
        } catch (err) {
          if (err instanceof DeadlineError) skipped++;
          else if (++failed <= 3) errors.push(`charts ${device}/${country}: ${msg(err)}`);
        }
      },
      2,
    );
    ranExtra = skipped === 0 && failed < combos.length;
    log(
      `[collect] other devices/countries: ${combos.length - failed - skipped}/${combos.length} combos, ` +
        `+${found.size - before} games (${((Date.now() - t) / 1000).toFixed(1)}s)`,
    );
  }

  // 3) A rotating handful of keyword searches. Keywords suggested by the analyzer (words from
  //    rising games' names) go first, then the fixed list continues where the last run stopped.
  const searched: string[] = [];
  let searchCursor = state.searchCursor ?? 0;
  if (!opts.quick && !http.pastDeadline()) {
    t = Date.now();
    const before = found.size;
    const fixed = cfg.searchKeywords as readonly string[];
    const dynamic = state.dynamicKeywords.filter((k) => !fixed.includes(k)).slice(0, Math.ceil(cfg.searchPerRun / 2));
    const queue = [...dynamic];
    while (queue.length < cfg.searchPerRun) {
      queue.push(fixed[searchCursor % fixed.length]);
      searchCursor = (searchCursor + 1) % fixed.length;
    }
    let failed = 0;
    const outerDeadline = http.getDeadline();
    http.setDeadline(Math.min(outerDeadline, Date.now() + cfg.searchBudgetMs));
    await mapLimit(
      queue,
      async (kw) => {
        try {
          for (const g of await omniSearch(http, sessionId, kw, cfg.searchPages)) add(g, `search:${kw}`, false);
          searched.push(kw);
        } catch (err) {
          if (!(err instanceof DeadlineError) && ++failed <= 3) errors.push(`search "${kw}": ${msg(err)}`);
        }
      },
      2,
    );
    http.setDeadline(outerDeadline);
    log(`[collect] search: ${searched.join(', ') || 'none'} → +${found.size - before} games (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  }

  return { found, charts, sponsored: [...sponsored], ranExtra, searched, searchCursor, errors };
}
