// Adapters for the Roblox endpoints we read. The explore and search APIs are undocumented (they
// power roblox.com/charts and search), so every response is checked and a shape change fails
// loudly with a clear message instead of silently writing garbage.
//
// Verified against live responses on 2026-11-28:
//   explore-api/v1/get-sorts      paginated via nextSortsPageToken, ~5 pages, ~25 game sorts
//   search-api/omni-search        40 results/page, paginated via nextPageToken
//   games.roblox.com/v1/games     max 50 universe ids per request
//   games.roblox.com/v1/games/votes, thumbnails.roblox.com/v1/games/icons   100 ids per request

import { mapLimit, type RobloxHttp } from './http';

export class SchemaError extends Error {}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new SchemaError(`Roblox API shape changed: ${msg}`);
}

export interface ChartGame {
  universeId: number;
  name: string;
  playerCount: number;
  isSponsored: boolean;
}

export interface ChartSort {
  sortId: string;
  name: string;
  games: ChartGame[];
}

export async function getAllSorts(http: RobloxHttp, sessionId: string, device: string, country: string): Promise<ChartSort[]> {
  const sorts: ChartSort[] = [];
  let token = '';
  for (let page = 0; page < 12; page++) {
    const url =
      `https://apis.roblox.com/explore-api/v1/get-sorts?sessionId=${sessionId}` +
      `&device=${encodeURIComponent(device)}&country=${encodeURIComponent(country)}` +
      (token ? `&sortsPageToken=${encodeURIComponent(token)}` : '');
    const j = await http.getJson<{ sorts?: unknown[]; nextSortsPageToken?: string }>(url);
    assert(Array.isArray(j.sorts), 'get-sorts: missing `sorts` array');
    for (const raw of j.sorts as Record<string, unknown>[]) {
      if (raw.contentType !== 'Games' || !Array.isArray(raw.games)) continue;
      assert(typeof raw.sortId === 'string', 'get-sorts: sort without sortId');
      sorts.push({
        sortId: raw.sortId as string,
        name: String(raw.sortDisplayName ?? raw.sortId),
        games: (raw.games as Record<string, unknown>[]).map(parseListGame).filter((g): g is ChartGame => g !== null),
      });
    }
    token = j.nextSortsPageToken ?? '';
    if (!token) break;
  }
  return sorts;
}

function parseListGame(g: Record<string, unknown>): ChartGame | null {
  const id = Number(g.universeId);
  if (!Number.isFinite(id) || id <= 0) return null;
  return {
    universeId: id,
    name: String(g.name ?? ''),
    playerCount: Number(g.playerCount ?? 0),
    isSponsored: Boolean(g.isSponsored),
  };
}

export async function omniSearch(http: RobloxHttp, sessionId: string, query: string, pages: number): Promise<ChartGame[]> {
  const out: ChartGame[] = [];
  let token = '';
  for (let p = 0; p < pages; p++) {
    const url =
      `https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(query)}` +
      `&sessionId=${sessionId}&pageType=all` +
      (token ? `&pageToken=${encodeURIComponent(token)}` : '');
    const j = await http.getJson<{ searchResults?: { contentGroupType?: string; contents?: Record<string, unknown>[] }[]; nextPageToken?: string }>(url);
    assert(Array.isArray(j.searchResults), 'omni-search: missing `searchResults`');
    for (const group of j.searchResults!) {
      if (group.contentGroupType !== 'Game' || !Array.isArray(group.contents)) continue;
      for (const c of group.contents) {
        const g = parseListGame(c);
        if (g) out.push(g);
      }
    }
    token = j.nextPageToken ?? '';
    if (!token) break;
  }
  return out;
}

export interface RawGame {
  id: number;
  rootPlaceId: number;
  name: string;
  description: string | null;
  creator: { id: number; name: string; type: string };
  price: number | null;
  playing: number;
  visits: number;
  maxPlayers: number;
  created: string;
  updated: string;
  favoritedCount: number;
  genre_l1?: string;
  genre_l2?: string;
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export async function getGames(http: RobloxHttp, ids: number[]): Promise<RawGame[]> {
  const batches = chunk(ids, 50);
  const results = await mapLimit(batches, async (batch) => {
    const j = await http.getJson<{ data?: RawGame[] }>(`https://games.roblox.com/v1/games?universeIds=${batch.join(',')}`);
    assert(Array.isArray(j.data), 'v1/games: missing `data`');
    return j.data!;
  });
  const games = results.flat();
  if (games.length) {
    const g = games[0];
    assert(typeof g.id === 'number' && typeof g.playing === 'number' && typeof g.visits === 'number', 'v1/games: unexpected game fields');
  }
  return games;
}

export async function getVotes(http: RobloxHttp, ids: number[]): Promise<Map<number, [number, number]>> {
  const out = new Map<number, [number, number]>();
  await mapLimit(chunk(ids, 100), async (batch) => {
    const j = await http.getJson<{ data?: { id: number; upVotes: number; downVotes: number }[] }>(
      `https://games.roblox.com/v1/games/votes?universeIds=${batch.join(',')}`,
    );
    assert(Array.isArray(j.data), 'v1/games/votes: missing `data`');
    for (const v of j.data!) out.set(v.id, [v.upVotes, v.downVotes]);
  });
  return out;
}

export async function getIcons(http: RobloxHttp, ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  await mapLimit(chunk(ids, 100), async (batch) => {
    const j = await http.getJson<{ data?: { targetId: number; state: string; imageUrl: string | null }[] }>(
      `https://thumbnails.roblox.com/v1/games/icons?universeIds=${batch.join(',')}&returnPolicy=PlaceHolder&size=150x150&format=Webp&isCircular=false`,
    );
    assert(Array.isArray(j.data), 'v1/games/icons: missing `data`');
    for (const t of j.data!) if (t.state === 'Completed' && t.imageUrl) out.set(t.targetId, t.imageUrl);
  });
  return out;
}
