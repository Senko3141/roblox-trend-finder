// Turns stored snapshots into per-game time series: finalizes daily rollups, then exposes an
// hourly CCU series (last 14 days) and daily averages (last 60 days) for every game.

import type { DailyFile, PollFile } from '../shared/types';
import { rollupDay } from '../storage/rollup';
import type { Store } from '../storage/store';

export const HOURS = 14 * 24;
export const DAYS = 60;

export interface History {
  now: Date; // time of the latest snapshot (not wall-clock, so demo data works)
  latest: PollFile | null;
  dayAgo: PollFile | null; // snapshot closest to 24h before `latest`
  days: string[]; // the DAYS days ending today, oldest first
  daily: Map<string, DailyFile>;
  firstSampleAt: string | null;
  /** hourly[id][i]: average CCU in hour i of the window; the last index is the current hour. */
  hourly(id: number): (number | null)[];
  dailyAvg(id: number): { day: string; avg: number | null; visits: number | null; fav: number | null; up: number | null; down: number | null }[];
}

const dayStr = (d: Date) => d.toISOString().slice(0, 10);

/** Roll up any day that has raw polls but no final daily file yet (today is rewritten every run). */
export async function finalizeRollups(store: Store): Promise<void> {
  const pollDays = await store.listPollDays();
  if (!pollDays.length) return;
  const lastPollDay = pollDays[pollDays.length - 1];
  for (const day of pollDays) {
    const existing = await store.readDaily(day);
    if (existing?.final) continue;
    const polls = await store.readPollsForDay(day);
    await store.writeDaily(rollupDay(day, polls, day < lastPollDay));
  }
}

export async function loadHistory(store: Store): Promise<History> {
  const pollDays = await store.listPollDays();
  let latest: PollFile | null = null;
  let dayAgo: PollFile | null = null;
  const recentPolls: PollFile[] = [];
  for (const day of pollDays.slice(-2)) recentPolls.push(...(await store.readPollsForDay(day)));
  recentPolls.sort((a, b) => a.t.localeCompare(b.t));
  latest = recentPolls[recentPolls.length - 1] ?? null;
  const now = latest ? new Date(latest.t) : new Date();
  if (latest) {
    const target = now.getTime() - 24 * 3_600_000;
    let best = Infinity;
    for (const p of recentPolls) {
      const diff = Math.abs(Date.parse(p.t) - target);
      if (diff < best && diff < 4 * 3_600_000) {
        best = diff;
        dayAgo = p;
      }
    }
  }

  const days: string[] = [];
  for (let i = DAYS - 1; i >= 0; i--) days.push(dayStr(new Date(now.getTime() - i * 86_400_000)));
  const daily = new Map<string, DailyFile>();
  for (const d of days) {
    const f = await store.readDaily(d);
    if (f) daily.set(d, f);
  }

  let firstSampleAt: string | null = null;
  const allDaily = await store.listDailyDays();
  if (allDaily.length) {
    const first = await store.readDaily(allDaily[0]);
    if (first) {
      let minHour = 24;
      for (const g of Object.values(first.games)) {
        const i = g.h.findIndex((v) => v !== null);
        if (i >= 0 && i < minHour) minHour = i;
      }
      firstSampleAt = `${first.day}T${String(Math.min(minHour, 23)).padStart(2, '0')}:00:00.000Z`;
    }
  }

  // Precompute the hour → (day, hourOfDay) mapping for the hourly window.
  const nowHourStart = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
  const hourSlots: { day: string; h: number }[] = [];
  for (let i = HOURS - 1; i >= 0; i--) {
    const t = new Date(nowHourStart - i * 3_600_000);
    hourSlots.push({ day: dayStr(t), h: t.getUTCHours() });
  }

  return {
    now,
    latest,
    dayAgo,
    days,
    daily,
    firstSampleAt,
    hourly(id) {
      const key = String(id);
      return hourSlots.map(({ day, h }) => daily.get(day)?.games[key]?.h[h] ?? null);
    },
    dailyAvg(id) {
      const key = String(id);
      return days.map((day) => {
        const g = daily.get(day)?.games[key];
        return { day, avg: g ? g.avg : null, visits: g?.visits ?? null, fav: g?.fav ?? null, up: g?.up ?? null, down: g?.down ?? null };
      });
    },
  };
}
