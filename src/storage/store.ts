// File layout of the data directory (checked out from the `data` branch in CI):
//
//   registry.json.gz            game metadata, keyed by universe id
//   state.json                  collector bookkeeping
//   polls/YYYY-MM-DD/HHMM.json.gz   one snapshot per run (kept a few days)
//   daily/YYYY-MM-DD.json.gz    per-game daily rollups with hourly averages (kept long-term)
//   ai/tags.json, ai/niches.json, ai/briefs.json   AI classification cache
//   out/payload.json            analyzer output (plaintext; never published as-is)

import { mkdir, readFile, readdir, rm, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { CollectorState, DailyFile, PollFile, Registry } from '../shared/types';

export class Store {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }

  path(...parts: string[]) {
    return join(this.root, ...parts);
  }

  // ---------- generic helpers ----------

  async readJson<T>(rel: string, fallback: T): Promise<T> {
    const p = this.path(rel);
    if (!existsSync(p)) return fallback;
    const raw = await readFile(p);
    const text = rel.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
    return JSON.parse(text) as T;
  }

  async writeJson(rel: string, data: unknown, pretty = false): Promise<void> {
    const p = this.path(rel);
    await mkdir(dirname(p), { recursive: true });
    const text = pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data);
    const body = rel.endsWith('.gz') ? gzipSync(text, { level: 9 }) : text;
    // Write-then-rename so a killed job never leaves a half-written file behind.
    const tmp = `${p}.tmp`;
    await writeFile(tmp, body);
    await rename(tmp, p);
  }

  // ---------- registry & state ----------

  readRegistry() {
    return this.readJson<Registry>('registry.json.gz', {});
  }
  writeRegistry(reg: Registry) {
    return this.writeJson('registry.json.gz', reg);
  }
  readState() {
    return this.readJson<CollectorState>('state.json', { runs: 0, dynamicKeywords: [] });
  }
  writeState(s: CollectorState) {
    return this.writeJson('state.json', s, true);
  }

  // ---------- polls ----------

  async writePoll(poll: PollFile) {
    const d = new Date(poll.t);
    const day = d.toISOString().slice(0, 10);
    const hhmm = d.toISOString().slice(11, 16).replace(':', '');
    await this.writeJson(`polls/${day}/${hhmm}.json.gz`, poll);
  }

  async listPollDays(): Promise<string[]> {
    const dir = this.path('polls');
    if (!existsSync(dir)) return [];
    return (await readdir(dir)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  }

  async readPollsForDay(day: string): Promise<PollFile[]> {
    const dir = this.path('polls', day);
    if (!existsSync(dir)) return [];
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json.gz')).sort();
    const out: PollFile[] = [];
    for (const f of files) out.push(await this.readJson<PollFile>(`polls/${day}/${f}`, null as never));
    return out.filter(Boolean);
  }

  // ---------- daily rollups ----------

  async listDailyDays(): Promise<string[]> {
    const dir = this.path('daily');
    if (!existsSync(dir)) return [];
    return (await readdir(dir))
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f))
      .map((f) => f.slice(0, 10))
      .sort();
  }

  readDaily(day: string) {
    return this.readJson<DailyFile | null>(`daily/${day}.json.gz`, null);
  }
  writeDaily(file: DailyFile) {
    return this.writeJson(`daily/${file.day}.json.gz`, file);
  }

  // ---------- retention ----------

  async prune(now: Date, pollDays: number, dailyDays: number) {
    const cutoff = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
    const pollCut = cutoff(pollDays);
    for (const day of await this.listPollDays()) {
      // Only drop raw polls once their day has a final rollup.
      if (day < pollCut && (await this.readDaily(day))?.final) {
        await rm(this.path('polls', day), { recursive: true, force: true });
      }
    }
    const dailyCut = cutoff(dailyDays);
    for (const day of await this.listDailyDays()) {
      if (day < dailyCut) await rm(this.path('daily', `${day}.json.gz`), { force: true });
    }
  }
}

export function dataDirFromArgs(argv = process.argv): string {
  const i = argv.indexOf('--data');
  if (i >= 0 && argv[i + 1]) return argv[i + 1];
  return process.env.DATA_DIR || 'data';
}
