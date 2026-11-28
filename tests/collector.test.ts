import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { discover } from '../src/collector/discover';
import type { RobloxHttp } from '../src/collector/http';
import { listingOnly, pickDue, snapshot } from '../src/collector/snapshot';
import { Store } from '../src/storage/store';

// A fake Roblox that answers the collector's URLs from the real chart fixture.
const fx = JSON.parse(gunzipSync(readFileSync('fixtures/charts-sample.json.gz')).toString());
const byId = new Map<number, any>(fx.games.map((g: any) => [g.id, g]));
const listGame = (id: number, sp = 0) => ({ universeId: id, name: byId.get(id)?.name ?? '?', playerCount: byId.get(id)?.playing ?? 0, totalUpVotes: byId.get(id)?.votes?.[0], totalDownVotes: byId.get(id)?.votes?.[1], isSponsored: !!sp });

function fakeHttp(): RobloxHttp {
  const stats = { requests: 0, retries: 0, failures: 0, rateLimited: 0, timeouts: 0 };
  const sortIds = Object.keys(fx.charts);
  return {
    stats,
    notes: [] as string[],
    note() {},
    pastDeadline: () => false,
    getDeadline: () => Infinity,
    setDeadline() {},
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
    const disc = await discover(http, state, now, () => {}, { force: true });
    expect(disc.errors).toEqual([]);
    expect(disc.ranExtra).toBe(true);
    expect(disc.searched.length).toBe(3);
    expect(disc.charts['up-and-coming'].length).toBeGreaterThan(50);
    const snap = await snapshot(http, registry, disc.found, now);
    expect(snap.newGames).toBe(fx.games.length);
    expect(snap.fromListings).toBe(0); // nothing known yet, so everything goes through the API once
    expect(snap.rows.length).toBe(fx.games.length);
    await store.writePoll({ t: now.toISOString(), rows: snap.rows, charts: disc.charts, sponsored: disc.sponsored });
    await store.writeRegistry(registry);

    const g = registry['10563114921'];
    expect(g.name).toBe('Steal An Egg');
    expect(g.iconUrl).toContain('rbxcdn');
    expect(g.lastChartedAt).toBe(now.toISOString());
    expect((await store.readPollsForDay('2026-11-28'))[0].rows.length).toBe(fx.games.length);

    // Half an hour later the charted games come free from the listings; no games API calls.
    const later = new Date(now.getTime() + 30 * 60_000);
    const before = http.stats.requests;
    const disc2 = await discover(http, await store.readState(), later, () => {}, { quick: true });
    expect(listingOnly(registry, later, disc2.found).length).toBe(disc2.found.size);
    const snap2 = await snapshot(http, registry, disc2.found, later);
    expect(snap2.fromApi).toBe(0);
    expect(snap2.rows.length).toBe(disc2.found.size);
    const steal = snap2.rows.find((r) => r[0] === 10563114921)!;
    expect(steal[2]).toBeGreaterThan(0); // visits carried from the full poll
    expect(http.stats.requests - before).toBeLessThan(10); // only the chart pages

    // A quiet, uncharted game isn't due again half an hour later.
    registry['10563114921'].lastPlaying = 5;
    registry['10563114921'].lastChartedAt = undefined;
    expect(pickDue(registry, new Date(later.getTime() + 30 * 60_000), new Map())).not.toContain(10563114921);
  });
});

describe('http client under rate limiting', () => {
  it('backs a host off on 429, keeps going, and stops at the deadline', async () => {
    const { RobloxHttp, DeadlineError } = await import('../src/collector/http');
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 2) return new Response('{"errors":[{"code":0,"message":"Too many requests"}]}', { status: 429 });
      return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const http = new RobloxHttp({ minGapMs: 10, maxGapMs: 1000, perHostConcurrency: 2, maxRetries: 3, timeoutMs: 1000 });
      await http.getJson('https://games.roblox.com/v1/a');
      const t0 = Date.now();
      await http.getJson('https://games.roblox.com/v1/b'); // 429 once, then succeeds after the host pause
      expect(Date.now() - t0).toBeGreaterThanOrEqual(5900);
      expect(http.stats.rateLimited).toBe(1);
      expect(http.hostSummary()).toContain('1×429');
      http.setDeadline(Date.now() - 1);
      await expect(http.getJson('https://games.roblox.com/v1/c')).rejects.toBeInstanceOf(DeadlineError);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
