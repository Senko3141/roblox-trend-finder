// Builds a synthetic `.demo-data/` directory from a real chart snapshot (fixtures/charts-sample.json.gz,
// captured from Roblox on 2026-11-28) so the analyzer and dashboard can be tried before the
// collector has built real history. The current numbers are real; the 14 days of history behind
// them are invented (young games ramp up, older games drift), and the dashboard says so.

import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import type { DailyFile, PollFile, PollRow, Registry } from '../shared/types';
import { descHash } from '../collector/snapshot';
import { Store } from '../storage/store';

interface FxGame {
  id: number;
  rootPlaceId: number;
  name: string;
  description: string;
  creator: { id: number; name: string; type: string };
  created: string;
  updated: string;
  genre_l1: string;
  genre_l2: string;
  playing: number;
  visits: number;
  favoritedCount: number;
  maxPlayers: number;
  price: number | null;
  votes: [number, number] | null;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const OUT = '.demo-data';

function rand(seed: number) {
  let x = seed % 2147483647;
  if (x <= 0) x += 2147483646;
  return () => (x = (x * 16807) % 2147483647) / 2147483647;
}

async function main() {
  const fx = JSON.parse(gunzipSync(readFileSync('fixtures/charts-sample.json.gz')).toString()) as {
    capturedAt: string;
    charts: Record<string, [number, number][]>;
    games: FxGame[];
  };
  await rm(OUT, { recursive: true, force: true });
  const store = new Store(OUT);
  const T = Math.floor(Date.parse(fx.capturedAt) / (30 * 60_000)) * 30 * 60_000;
  const season = (t: number) => 1 + 0.3 * Math.cos((2 * Math.PI * (new Date(t).getUTCHours() - 20)) / 24);

  // CCU of game g at time t (ms), anchored so that ccu(T) equals the real snapshot.
  const curves = new Map<number, (t: number) => number>();
  for (const g of fx.games) {
    const r = rand(g.id);
    const ageDays = (T - Date.parse(g.created)) / DAY;
    const P = Math.max(g.playing, 1);
    let shape: (daysBack: number) => number;
    if (ageDays < 30) {
      const rate = Math.min(0.6, Math.max(0.05, (Math.log(P / 5) / Math.max(ageDays, 1)) * 0.8));
      shape = (d) => (d > ageDays ? 0 : P * Math.exp(-rate * d));
    } else {
      const drift = -0.05 + r() * 0.08; // per day; negative = was bigger before
      shape = (d) => P * Math.exp(drift * d);
    }
    const sT = season(T);
    curves.set(g.id, (t) => {
      const d = (T - t) / DAY;
      const noise = 0.92 + r() * 0.16;
      return Math.max(0, Math.round((shape(d) * season(t) * noise) / sT));
    });
  }

  const rowAt = (g: FxGame, t: number): PollRow => {
    const ccu = t === T ? g.playing : curves.get(g.id)!(t);
    const back = (T - t) / HOUR;
    const visits = Math.max(0, Math.round(g.visits - g.playing * 2.2 * back));
    const frac = g.visits ? visits / g.visits : 1;
    return [g.id, ccu, visits, Math.round(g.favoritedCount * frac), g.votes ? Math.round(g.votes[0] * frac) : null, g.votes ? Math.round(g.votes[1] * frac) : null];
  };

  const created = new Map(fx.games.map((g) => [g.id, Date.parse(g.created)]));
  const chartsAt = (t: number): Record<string, number[]> => {
    const shift = Math.round((T - t) / (8 * HOUR)); // young games sat a few places lower earlier on
    const out: Record<string, number[]> = {};
    for (const [sort, list] of Object.entries(fx.charts)) {
      const ids = list.filter(([, sp]) => !sp).map(([id]) => id);
      const keyed = ids.map((id, i) => ({ id, k: i + ((T - (created.get(id) ?? 0)) / DAY < 21 ? shift : 0) }));
      out[sort] = keyed.sort((a, b) => a.k - b.k).map((x) => x.id);
    }
    return out;
  };
  const sponsored = [...new Set(Object.values(fx.charts).flat().filter(([, sp]) => sp).map(([id]) => id))];

  // Raw polls every 30 minutes from the start of the day two days back (so rollups and polls meet at midnight).
  const pollStart = Math.floor((T - 48 * HOUR) / DAY) * DAY;
  for (let t = pollStart; t <= T; t += 30 * 60_000) {
    const poll: PollFile = { t: new Date(t).toISOString(), rows: fx.games.map((g) => rowAt(g, t)), charts: chartsAt(t), sponsored };
    await store.writePoll(poll);
  }

  // Final daily rollups for the 12 days before that.
  const firstPollDay = new Date(pollStart).toISOString().slice(0, 10);
  for (let d = 14; d >= 1; d--) {
    const dayStart = Math.floor((T - d * DAY) / DAY) * DAY;
    const day = new Date(dayStart).toISOString().slice(0, 10);
    if (day >= firstPollDay) continue;
    const file: DailyFile = { day, final: true, games: {} };
    for (const g of fx.games) {
      if (dayStart + DAY < Date.parse(g.created)) continue;
      const h = Array.from({ length: 24 }, (_, i) => curves.get(g.id)!(dayStart + i * HOUR + 30 * 60_000));
      const end = rowAt(g, dayStart + DAY - HOUR);
      const avg = Math.round(h.reduce((a, b) => a + b, 0) / 24);
      if (avg === 0) continue;
      file.games[g.id] = { h, avg, peak: Math.max(...h), n: 48, visits: end[2], fav: end[3], up: end[4], down: end[5] };
    }
    await store.writeDaily(file);
  }

  const registry: Registry = {};
  const iso = new Date(T).toISOString();
  for (const g of fx.games) {
    const sources = Object.entries(fx.charts)
      .filter(([, l]) => l.some(([id]) => id === g.id))
      .map(([s]) => `chart:${s}`);
    registry[g.id] = {
      id: g.id,
      placeId: g.rootPlaceId,
      name: g.name,
      description: g.description,
      descHash: descHash(g.name + '\n' + g.description),
      creator: g.creator,
      created: g.created,
      updated: g.updated,
      genre: g.genre_l1 ?? '',
      subgenre: g.genre_l2 ?? '',
      maxPlayers: g.maxPlayers,
      price: g.price,
      firstSeen: new Date(T - 14 * DAY).toISOString(),
      lastSeen: iso,
      lastChartedAt: iso,
      lastPolled: iso,
      lastPlaying: g.playing,
      sources: sources.slice(0, 8),
    };
  }
  await store.writeRegistry(registry);
  await store.writeState({ runs: 96, lastRunAt: iso, dynamicKeywords: [], lastRun: { at: iso, durationMs: 0, requests: 0, retries: 0, failures: 0, rateLimited: 0, discovered: fx.games.length, newGames: 0, polled: fx.games.length, errors: [] } });
  await store.writeJson('demo.json', { demo: true, note: 'Synthetic history built from a real chart snapshot.' }, true);
  console.log(`[demo] wrote ${OUT}/ with ${fx.games.length} games and 14 days of synthetic history`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
