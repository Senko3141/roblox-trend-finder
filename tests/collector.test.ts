import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { discover } from '../src/collector/discover';
import type { RobloxHttp } from '../src/collector/http';
import { pickDue, snapshot } from '../src/collector/snapshot';
import { Store } from '../src/storage/store';

// A fake Roblox that answers the collector's URLs from the real chart fixture.
const fx = JSON.parse(gunzipSync(readFileSync('fixtures/charts-sample.json.gz')).toString());
const byId = new Map<number, any>(fx.games.map((g: any) => [g.id, g]));
const listGame = (id: number, sp = 0) => ({ universeId: id, name: byId.get(id)?.name ?? '?', playerCount: byId.get(id)?.playing ?? 0, isSponsored: !!sp });

function fakeHttp(): RobloxHttp {
  const stats = { requests: 0, retries: 0, failures: 0, rateLimited: 0 };
  const sortIds = Object.keys(fx.charts);
  return {
    stats,
    async getJson(url: string) {
      stats.requests++;
      const u = new URL(url);
      if (u.pathname.endsWith('/get-sorts')) {
        const page = Number(u.searchParams.get('sortsPageToken') ?? 0);
        const slice = sortIds.slice(page * 6, page * 6 + 6);
        return {
          sorts: [{ contentType: 'Filters', sortId: 'filters_v5' }, ...slice.map((s) => ({ contentType: 'Games', sortId: s, sortDisplayName: s, games: fx.charts[s].map(([id, sp]: [number, number]) => listGame(id, sp)) }))],
          nextSortsPageToken: (page + 1) * 6 < sortIds.length ? String(page + 1) : '',
        };
      }
      if (u.pathname.endsWith('/omni-search')) {
        const q = u.searchParams.get('searchQuery')!;
        const hits = fx.games.filter((g: any) => g.name.toLowerCase().includes(q)).slice(0, 40);
        return { searchResults: hits.map((g: any) => ({ contentGroupType: 'Game', contents: [listGame(g.id)] })), nextPageToken: '' };
      }
      const ids = (u.searchParams.get('universeIds') ?? '').split(',').map(Number);
      if (u.pathname === '/v1/games') {
        expect(ids.length).toBeLessThanOrEqual(50);
        return { data: ids.filter((id) => byId.has(id)).map((id) => { const g = byId.get(id); return { ...g, creator: g.creator, rootPlaceId: g.rootPlaceId }; }) };
      }
      if (u.pathname === '/v1/games/votes') return { data: ids.map((id) => ({ id, upVotes: byId.get(id)?.votes?.[0] ?? 0, downVotes: byId.get(id)?.votes?.[1] ?? 0 })) };
      if (u.pathname === '/v1/games/icons') return { data: ids.map((id) => ({ targetId: id, state: 'Completed', imageUrl: `https://tr.rbxcdn.com/x/${id}` })) };
      throw new Error('unexpected url ' + url);
    },
  } as unknown as RobloxHttp;
}

describe('collector flow', () => {
  it('discovers charts, polls games and writes a snapshot', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rtf-'));
    const store = new Store(dir);
    const http = fakeHttp();
    const state = await store.readState();
    const registry = await store.readRegistry();
    const now = new Date('2026-11-28T13:37:00Z');
    const disc = await discover(http, state, now, Date.now() + 60_000, { force: true });
    expect(disc.errors).toEqual([]);
    expect(disc.ranExtra && disc.ranSearch).toBe(true);
    expect(disc.charts['up-and-coming'].length).toBeGreaterThan(50);
    const due = pickDue(registry, now, disc.found);
    const snap = await snapshot(http, registry, due, disc.found, now);
    expect(snap.errors).toEqual([]);
    expect(snap.newGames).toBe(fx.games.length);
    expect(snap.rows.length).toBe(fx.games.length);
    await store.writePoll({ t: now.toISOString(), rows: snap.rows, charts: disc.charts, sponsored: disc.sponsored });
    await store.writeRegistry(registry);

    const g = registry['10563114921'];
    expect(g.name).toBe('Steal An Egg');
    expect(g.iconUrl).toContain('rbxcdn');
    expect(g.lastChartedAt).toBe(now.toISOString());
    expect((await store.readPollsForDay('2026-11-28'))[0].rows.length).toBe(fx.games.length);

    // Half an hour later, quiet games that are not hot or charted are not due again.
    registry['10563114921'].lastPlaying = 5;
    registry['10563114921'].lastChartedAt = undefined;
    const later = new Date(now.getTime() + 30 * 60_000);
    expect(pickDue(registry, later, new Map())).not.toContain(10563114921);
  });
});
