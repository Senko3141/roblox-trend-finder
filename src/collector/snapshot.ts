// Snapshotting: record every known game's live player count on a schedule while spending as few
// requests as possible on Roblox's strictly rate-limited games endpoint.
//
//   1. Games in this run's charts/searches whose last full poll is recent get a free row from the
//      listing (live players + votes), with visits/favorites carried from that full poll.
//   2. Everything else that's due goes through the games API, highest priority first, until the
//      time budget runs out: new games, stale full polls, unlisted hot games, then warm/cold ones.

import { createHash } from 'node:crypto';
import { CONFIG } from '../shared/config';
import type { GameMeta, PollRow, Registry } from '../shared/types';
import type { RobloxHttp } from './http';
import type { Found } from './discover';
import { getGames, getIcons, getVotes, type RawGame } from './roblox';

const HOUR = 3_600_000;
const DESC_MAX = 700;
const MAX_SOURCES = 8;

export function descHash(s: string) {
  return createHash('sha1').update(s).digest('hex').slice(0, 12);
}

const age = (now: number, iso?: string) => (iso ? now - Date.parse(iso) : Infinity);

/** Known games that can be snapshotted from this run's listings without an API call. */
export function listingOnly(registry: Registry, now: Date, discovered: Map<number, Found>): number[] {
  const t = now.getTime();
  return [...discovered.keys()].filter((id) => {
    const g = registry[String(id)];
    return g && age(t, g.lastFullPoll) < fullPollInterval(id);
  });
}

/** Per-game refresh interval (±25% around fullPollEveryHours) so full refreshes don't all land in one run. */
function fullPollInterval(id: number) {
  return CONFIG.polling.fullPollEveryHours * HOUR * (0.75 + (id % 51) / 100);
}

/** Games that need the games API this run, highest priority first. */
export function pickDue(registry: Registry, now: Date, discovered: Map<number, Found>, skip: Set<number> = new Set()): number[] {
  const p = CONFIG.polling;
  const t = now.getTime();
  const scored: { id: number; pri: number }[] = [];
  const slack = 5 * 60_000; // runs drift by a few minutes; don't miss a slot over it

  for (const [id, f] of discovered) {
    if (skip.has(id)) continue;
    // New games first, then listed games whose full poll went stale.
    scored.push({ id, pri: (registry[String(id)] ? 1e11 : 1e12) + f.playerCount });
  }

  for (const g of Object.values(registry)) {
    if (discovered.has(g.id)) continue;
    const playing = g.lastPlaying ?? 0;
    const since = age(t, g.lastPolled);
    if (playing >= p.hotMinPlaying || age(t, g.lastChartedAt) <= p.chartRecentHours * HOUR) {
      scored.push({ id: g.id, pri: 1e10 + playing });
    } else if (playing >= p.warmMinPlaying) {
      if (since >= p.warmEveryHours * HOUR - slack) scored.push({ id: g.id, pri: playing * (since / (p.warmEveryHours * HOUR)) });
    } else {
      if (g.quietSince && age(t, g.quietSince) > p.dropAfterQuietDays * 24 * HOUR) continue;
      if (since >= p.coldEveryHours * HOUR - slack) scored.push({ id: g.id, pri: playing });
    }
  }
  scored.sort((a, b) => b.pri - a.pri);
  return scored.slice(0, p.maxGamesPerRun).map((s) => s.id);
}

function touch(g: GameMeta, playing: number, nowIso: string, found?: Found) {
  g.lastPolled = nowIso;
  g.lastPlaying = playing;
  g.quietSince = playing >= CONFIG.polling.warmMinPlaying ? undefined : (g.quietSince ?? nowIso);
  if (found) {
    g.lastSeen = nowIso;
    if (found.charted) g.lastChartedAt = nowIso;
    g.sources = [...new Set([...found.sources, ...g.sources])].slice(0, MAX_SOURCES);
    if (found.up !== null && found.down !== null) {
      g.lastUp = found.up;
      g.lastDown = found.down;
      g.lastVotesAt = nowIso;
    }
  }
}

function applyRaw(reg: Registry, raw: RawGame, nowIso: string, found?: Found): boolean {
  const key = String(raw.id);
  const prev = reg[key];
  const description = (raw.description ?? '').slice(0, DESC_MAX);
  const g: GameMeta = {
    ...prev,
    id: raw.id,
    placeId: raw.rootPlaceId,
    name: raw.name,
    description,
    descHash: descHash(raw.name + '\n' + description),
    creator: { id: raw.creator?.id ?? 0, name: raw.creator?.name ?? '', type: raw.creator?.type ?? '' },
    created: raw.created,
    updated: raw.updated,
    genre: raw.genre_l1 ?? '',
    subgenre: raw.genre_l2 ?? '',
    maxPlayers: raw.maxPlayers,
    price: raw.price ?? null,
    firstSeen: prev?.firstSeen ?? nowIso,
    lastSeen: prev?.lastSeen ?? nowIso,
    sources: prev?.sources ?? [],
    lastFullPoll: nowIso,
    lastVisits: raw.visits,
    lastFav: raw.favoritedCount,
  };
  touch(g, raw.playing, nowIso, found);
  reg[key] = g;
  return !prev;
}

export interface SnapshotResult {
  rows: PollRow[];
  newGames: number;
  fromListings: number;
  fromApi: number;
  due: number;
}

export async function snapshot(
  http: RobloxHttp,
  registry: Registry,
  discovered: Map<number, Found>,
  now: Date,
  log: (msg: string) => void = () => {},
): Promise<SnapshotResult> {
  const nowIso = now.toISOString();
  const t0 = Date.now();
  const rows = new Map<number, PollRow>();

  // 1) Free rows from listings.
  const free = listingOnly(registry, now, discovered);
  for (const id of free) {
    const g = registry[String(id)];
    const f = discovered.get(id)!;
    touch(g, f.playerCount, nowIso, f);
    rows.set(id, [id, f.playerCount, g.lastVisits ?? 0, g.lastFav ?? 0, g.lastUp ?? null, g.lastDown ?? null]);
  }

  // 2) The games API for everything else that's due.
  const due = pickDue(registry, now, discovered, new Set(free));
  log(`[collect] ${free.length} games snapshotted from listings, ${due.length} need the games API`);
  const raws: RawGame[] = due.length ? await getGames(http, due, log) : [];
  log(`[collect] games API: ${raws.length}/${due.length} polled (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

  let newGames = 0;
  const returned = new Set<number>();
  for (const raw of raws) {
    returned.add(raw.id);
    if (applyRaw(registry, raw, nowIso, discovered.get(raw.id))) newGames++;
  }
  // Ids Roblox answered for but didn't return (deleted, private, moderated): cool them down so
  // they aren't retried every run. Ids in batches that failed or were skipped stay due.
  for (let i = 0; i < due.length; i += 50) {
    const batch = due.slice(i, i + 50);
    if (!batch.some((id) => returned.has(id))) continue;
    for (const id of batch) {
      const g = registry[String(id)];
      if (!returned.has(id) && g) touch(g, 0, nowIso);
    }
  }

  // Votes: listings already carry them; the API is only for polled games without recent votes.
  const tNow = now.getTime();
  const voteIds = raws
    .map((r) => registry[String(r.id)])
    .filter((g) => (g.lastPlaying ?? 0) >= CONFIG.polling.warmMinPlaying && age(tNow, g.lastVotesAt) >= CONFIG.polling.votesEveryHours * HOUR)
    .map((g) => g.id);
  if (voteIds.length && !http.pastDeadline()) {
    const votes = await getVotes(http, voteIds);
    for (const [id, [up, down]] of votes) {
      const g = registry[String(id)];
      g.lastUp = up;
      g.lastDown = down;
      g.lastVotesAt = nowIso;
    }
  }
  for (const raw of raws) {
    const g = registry[String(raw.id)];
    rows.set(raw.id, [raw.id, raw.playing, raw.visits, raw.favoritedCount, g.lastUp ?? null, g.lastDown ?? null]);
  }
  // Listed games whose refresh didn't happen this run (time ran out) still get their live count.
  for (const [id, f] of discovered) {
    const g = registry[String(id)];
    if (rows.has(id) || !g) continue;
    touch(g, f.playerCount, nowIso, f);
    rows.set(id, [id, f.playerCount, g.lastVisits ?? 0, g.lastFav ?? 0, g.lastUp ?? null, g.lastDown ?? null]);
  }

  // Icons for games the dashboard might show; the CDN URLs last ~180 days, refresh monthly.
  if (!http.pastDeadline()) {
    const iconIds = [...rows.values()]
      .filter((r) => r[1] >= 50)
      .map((r) => registry[String(r[0])])
      .filter((g) => g && (!g.iconUrl || age(tNow, g.iconFetchedAt) > 30 * 24 * HOUR))
      .slice(0, 1000)
      .map((g) => g.id);
    if (iconIds.length) {
      const icons = await getIcons(http, iconIds);
      for (const [id, url] of icons) {
        const g = registry[String(id)];
        g.iconUrl = url;
        g.iconFetchedAt = nowIso;
      }
    }
  }

  return { rows: [...rows.values()], newGames, fromListings: free.length, fromApi: raws.length, due: due.length };
}
