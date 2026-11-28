import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { detectFamilies, normalizeName, templatesFor } from '../src/analyzer/clones';
import { extractJson } from '../src/analyzer/ai/llm';
import { growth } from '../src/analyzer/metrics';
import { percentiles } from '../src/analyzer/niches';
import { decryptBytes, encryptBytes } from '../src/shared/crypto';
import { rollupDay } from '../src/storage/rollup';

describe('clone families', () => {
  it('normalizes Roblox-style titles', () => {
    expect(normalizeName('[🏹] Shoot Arrows For Animals!')).toEqual(['shoot', 'arrows', 'for', 'animals']);
    expect(normalizeName('[✨UPD 3] Steal An Egg 🥚')).toEqual(['steal', 'a', 'egg']);
    expect(normalizeName('🦃 [TURKEY] Pet Simulator 99! 🍁')).toEqual(['pet', 'simulator']);
  });

  it('only builds templates whose wildcard covers a content word', () => {
    const t = templatesFor(['steal', 'a', 'egg']);
    expect(t).toContain('steal a ___');
    expect(t).not.toContain('steal ___ egg'); // the wildcard would only cover "a"
  });

  it('groups name-template clones and ignores one-offs', () => {
    const games = [
      'Steal a Brainrot', 'Steal An Egg', '[⚡] Steal a Superpower!', 'Throw Food For Animals', 'Snipe For Animals',
      '[🏹] Shoot Arrows For Animals!', 'Blox Fruits', 'Brookhaven 🏡RP',
    ].map((name, i) => ({ id: i + 1, name }));
    const { families, byGame } = detectFamilies(games, 3);
    const labels = families.map((f) => f.label).sort();
    expect(labels).toEqual(['Steal a ___', '___ for Animals']);
    expect(byGame.get(7)).toBeUndefined();
  });

  it('does not count one title re-uploaded as a family', () => {
    const games = ['Steal a Brainrot', 'Steal a Brainrot', '[UPD] Steal a Brainrot'].map((name, i) => ({ id: i + 1, name }));
    expect(detectFamilies(games, 3).families).toHaveLength(0);
  });

  it('adds AI cloneOf families for games the names do not reveal', () => {
    const games = ['Brain Heist', 'Rot Raiders', 'Meme Thieves'].map((name, i) => ({ id: i + 1, name, cloneOf: 'Steal a Brainrot' }));
    const { families } = detectFamilies(games, 3);
    expect(families[0].label).toBe('Copies of Steal a Brainrot');
  });
});

describe('scoring helpers', () => {
  it('percentiles handle ties and nulls', () => {
    expect(percentiles([1, 2, 3])).toEqual([0, 50, 100]);
    expect(percentiles([5, 5, null, 10])).toEqual([25, 25, 50, 100]);
  });

  it('growth floors tiny bases', () => {
    expect(growth(30, 3)).toBeCloseTo(27 / 25);
    expect(growth(200, 100)).toBe(1);
    expect(growth(null, 100)).toBeNull();
  });
});

describe('rollup', () => {
  it('averages per UTC hour and keeps the latest counters', () => {
    const f = rollupDay(
      '2026-11-28',
      [
        { t: '2026-11-28T10:07:00.000Z', rows: [[1, 100, 1000, 10, 5, 1]], charts: { 'up-and-coming': [1] }, sponsored: [] },
        { t: '2026-11-28T10:37:00.000Z', rows: [[1, 200, 1100, 11, null, null]], charts: { 'up-and-coming': [2, 1] }, sponsored: [] },
        { t: '2026-11-28T11:07:00.000Z', rows: [[1, 300, 1200, 12, 7, 2]], charts: {}, sponsored: [] },
      ],
      false,
    );
    const g = f.games['1'];
    expect(g.h[10]).toBe(150);
    expect(g.h[11]).toBe(300);
    expect(g.avg).toBe(200);
    expect(g.peak).toBe(300);
    expect([g.visits, g.up, g.down]).toEqual([1200, 7, 2]);
    expect(g.chart).toEqual({ 'up-and-coming': 1 });
  });
});

describe('payload crypto', () => {
  it('round-trips and rejects a wrong passphrase', async () => {
    const plain = new Uint8Array(gzipSync(JSON.stringify({ hello: 'world' })));
    const enc = await encryptBytes(plain, 'correct horse battery staple', 1000);
    const back = await decryptBytes(enc, 'correct horse battery staple');
    expect(JSON.parse(gunzipSync(back).toString())).toEqual({ hello: 'world' });
    await expect(decryptBytes(enc, 'wrong passphrase!!')).rejects.toThrow();
  });
});

describe('extractJson', () => {
  it('reads fenced or chatty replies', () => {
    expect(extractJson('Sure!\n```json\n[{"a": "x]"}]\n```')).toEqual([{ a: 'x]' }]);
    expect(extractJson('Here you go: {"b": {"c": 1}} thanks')).toEqual({ b: { c: 1 } });
  });
});
