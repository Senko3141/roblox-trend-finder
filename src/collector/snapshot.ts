// Snapshotting: decide which known games are due a poll, fetch their live stats, and keep the
// registry's metadata current (v1/games returns full metadata with every stats call).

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

/** Tiered polling: hot games every run, warm every few hours, cold daily, long-quiet ones dropped. */
export function pickDue(registry: Registry, now: Date, discovered: Map<number, Found>): number[] {
  const p = CONFIG.polling;
  const t = now.getTime();
  const age = (iso?: string) => (iso ? t - Date.parse(iso) : Infinity);
  const scored: { id: number; pri: number }[] = [];

  for (const id of discovered.keys()) scored.push({ id, pri: 1e12 + (discovered.get(id)!.playerCount || 0) });

  for (const g of Object.values(registry)) {
    if (discovered.has(g.id)) continue;
    const playing = g.lastPlaying ?? 0;
    const sincePoll = age(g.lastPolled);
    const hot = playing >= p.hotMinPlaying || age(g.lastChartedAt) <= p.chartRecentHours * HOUR;
    let due: boolean;
    if (hot) due = true;
    else if (playing >= p.warmMinPlaying) due = sincePoll >= p.warmEveryHours * HOUR - 5 * 60_000;
    else {
      if (g.quietSince && age(g.quietSince) > p.dropAfterQuietDays * 24 * HOUR) continue;
      due = sincePoll >= p.coldEveryHours * HOUR - 5 * 60_000;
    }
    if (due) scored.push({ id: g.id, pri: playing });
  }
  scored.sort((a, b) => b.pri - a.pri);
  return scored.slice(0, p.maxGamesPerRun).map((s) => s.id);
}

function applyRaw(reg: Registry, raw: RawGame, nowIso: string, found?: Found): boolean {
  const key = String(raw.id);
  const prev = reg[key];
  const description = (raw.description ?? '').slice(0, DESC_MAX);
  const sources = found ? [...found.sources] : [];
  const meta: GameMeta = {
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
    lastSeen: found ? nowIso : (prev?.lastSeen ?? nowIso),
    lastChartedAt: found?.charted ? nowIso : prev?.lastChartedAt,
    lastPolled: nowIso,
    lastPlaying: raw.playing,
    quietSince:
      raw.playing >= CONFIG.polling.warmMinPlaying ? undefined : (prev?.quietSince ?? nowIso),
    sources: [...new Set([...sources, ...(prev?.sources ?? [])])].slice(0, MAX_SOURCES),
    iconUrl: prev?.iconUrl,
    iconFetchedAt: prev?.iconFetchedAt,
  };
  reg[key] = meta;
  return !prev;
}

export interface SnapshotResult {
  rows: PollRow[];
  newGames: number;
  errors: string[];
}

export async function snapshot(
  http: RobloxHttp,
  registry: Registry,
  ids: number[],
  discovered: Map<number, Found>,
  now: Date,
): Promise<SnapshotResult> {
  const nowIso = now.toISOString();
  const errors: string[] = [];
  let raws: RawGame[] = [];
  try {
    raws = await getGames(http, ids);
  } catch (err) {
    errors.push(`games: ${String(err).slice(0, 300)}`);
    return { rows: [], newGames: 0, errors };
  }

  let newGames = 0;
  const returned = new Set<number>();
  for (const raw of raws) {
    returned.add(raw.id);
    if (applyRaw(registry, raw, nowIso, discovered.get(raw.id))) newGames++;
  }
  // Ids Roblox didn't return (deleted, private, moderated): cool them down so they aren't retried every run.
  for (const id of ids) {
    const g = registry[String(id)];
    if (!returned.has(id) && g) {
      g.lastPolled = nowIso;
      g.lastPlaying = 0;
      g.quietSince ??= nowIso;
    }
  }

  // Votes move slowly, so only fetch them for games that matter right now (or are new).
  const voteIds = raws.filter((r) => r.playing >= CONFIG.polling.hotMinPlaying || discovered.has(r.id)).map((r) => r.id);
  let votes = new Map<number, [number, number]>();
  try {
    votes = await getVotes(http, voteIds);
  } catch (err) {
    errors.push(`votes: ${String(err).slice(0, 200)}`);
  }

  // Icons for games the dashboard might show; the CDN URLs last ~180 days, refresh monthly.
  const iconIds = raws
    .filter((r) => r.playing >= 50)
    .map((r) => registry[String(r.id)])
    .filter((g) => !g.iconFetchedAt || Date.parse(nowIso) - Date.parse(g.iconFetchedAt) > 30 * 24 * HOUR)
    .slice(0, 2000)
    .map((g) => g.id);
  if (iconIds.length) {
    try {
      const icons = await getIcons(http, iconIds);
      for (const id of iconIds) {
        const g = registry[String(id)];
        g.iconFetchedAt = nowIso;
        if (icons.has(id)) g.iconUrl = icons.get(id);
      }
    } catch (err) {
      errors.push(`icons: ${String(err).slice(0, 200)}`);
    }
  }

  const rows: PollRow[] = raws.map((r) => {
    const v = votes.get(r.id);
    return [r.id, r.playing, r.visits, r.favoritedCount, v ? v[0] : null, v ? v[1] : null];
  });
  return { rows, newGames, errors };
}
