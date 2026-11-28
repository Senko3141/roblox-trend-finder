// Discovery decides which games exist for us: Roblox's charts (every run for the primary combo,
// every few hours across other devices/countries) plus keyword sweeps through search.

import { randomUUID } from 'node:crypto';
import { CONFIG } from '../shared/config';
import type { CollectorState } from '../shared/types';
import { mapLimit, type RobloxHttp } from './http';
import { getAllSorts, omniSearch, type ChartGame } from './roblox';

export interface Found {
  sources: Set<string>;
  playerCount: number;
  name: string;
  charted: boolean;
}

export interface DiscoveryResult {
  found: Map<number, Found>;
  charts: Record<string, number[]>; // primary combo, sponsored removed, rank order
  sponsored: number[];
  ranExtra: boolean;
  ranSearch: boolean;
  errors: string[];
}

const hoursSince = (iso: string | undefined, now: Date) => (iso ? (now.getTime() - Date.parse(iso)) / 3_600_000 : Infinity);

export async function discover(
  http: RobloxHttp,
  state: CollectorState,
  now: Date,
  deadline: number,
  opts: { force?: boolean; quick?: boolean } = {},
): Promise<DiscoveryResult> {
  const cfg = CONFIG.discovery;
  const sessionId = randomUUID();
  const found = new Map<number, Found>();
  const errors: string[] = [];
  const add = (g: ChartGame, source: string, charted: boolean) => {
    let f = found.get(g.universeId);
    if (!f) found.set(g.universeId, (f = { sources: new Set(), playerCount: g.playerCount, name: g.name, charted: false }));
    f.sources.add(source);
    f.playerCount = Math.max(f.playerCount, g.playerCount);
    f.charted ||= charted;
  };

  // 1) Primary charts, every run. These ranks are stored with the snapshot.
  const charts: Record<string, number[]> = {};
  const sponsored = new Set<number>();
  try {
    const sorts = await getAllSorts(http, sessionId, cfg.primary.device, cfg.primary.country);
    for (const s of sorts) {
      charts[s.sortId] = [];
      for (const g of s.games) {
        if (g.isSponsored) {
          sponsored.add(g.universeId); // paid placement: discovered, but not counted as a chart signal
          add(g, `ad:${s.sortId}`, false);
          continue;
        }
        charts[s.sortId].push(g.universeId);
        add(g, `chart:${s.sortId}`, true);
      }
    }
  } catch (err) {
    errors.push(`charts (primary): ${String(err).slice(0, 300)}`);
  }

  // 2) Other devices and countries, every few hours.
  let ranExtra = false;
  if (!opts.quick && (opts.force || hoursSince(state.lastExtraDiscoveryAt, now) >= cfg.extraEveryHours)) {
    const devices = [cfg.primary.device, ...cfg.extraDevices];
    const combos = devices.flatMap((d) => cfg.extraCountries.map((c) => [d, c] as const)).filter(
      ([d, c]) => !(d === cfg.primary.device && c === cfg.primary.country),
    );
    let failed = 0;
    await mapLimit(
      combos,
      async ([device, country]) => {
        if (Date.now() > deadline) return;
        try {
          for (const s of await getAllSorts(http, sessionId, device, country)) {
            for (const g of s.games) if (!g.isSponsored) add(g, `chart:${s.sortId}`, true);
          }
        } catch (err) {
          failed++;
          if (failed <= 3) errors.push(`charts ${device}/${country}: ${String(err).slice(0, 200)}`);
        }
      },
      3,
    );
    ranExtra = Date.now() <= deadline;
  }

  // 3) Keyword sweeps, about once a day. Dynamic keywords come from the analyzer (words from rising games).
  let ranSearch = false;
  if (!opts.quick && (opts.force || hoursSince(state.lastSearchAt, now) >= cfg.searchEveryHours)) {
    const keywords = [...new Set([...state.dynamicKeywords, ...cfg.searchKeywords].map((k) => k.toLowerCase().trim()).filter(Boolean))];
    let failed = 0;
    await mapLimit(
      keywords,
      async (kw) => {
        if (Date.now() > deadline) return;
        try {
          for (const g of await omniSearch(http, sessionId, kw, cfg.searchPages)) add(g, `search:${kw}`, false);
        } catch (err) {
          failed++;
          if (failed <= 3) errors.push(`search "${kw}": ${String(err).slice(0, 200)}`);
        }
      },
      3,
    );
    ranSearch = Date.now() <= deadline;
  }

  return { found, charts, sponsored: [...sponsored], ranExtra, ranSearch, errors };
}
