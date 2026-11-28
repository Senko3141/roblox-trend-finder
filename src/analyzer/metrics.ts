// Per-game numbers: current CCU, growth over 24h / 7d, engagement ratios, chart ranks.

import { CONFIG, MOMENTUM_SORTS } from '../shared/config';
import type { GameMeta, PollRow } from '../shared/types';
import type { History } from './history';

export interface GameMetrics {
  id: number;
  ccu: number;
  avg24: number | null;
  prev24: number | null;
  growth24h: number | null;
  avg7: number | null;
  prev7: number | null;
  growth7d: number | null;
  growth6h: number | null;
  likeRatio: number | null;
  favPer1k: number | null;
  visitsPerDay: number | null;
  ageDays: number;
  charts: Record<string, number>;
  rankDelta24h: Record<string, number>;
  momentumPlacements: number; // non-sponsored placements on Up-and-Coming / Top Trending
  hourly: (number | null)[];
  daily: { day: string; avg: number | null }[];
  breakout: boolean;
}

function mean(xs: (number | null)[], minCount: number): number | null {
  let s = 0;
  let n = 0;
  for (const x of xs) if (x !== null) (s += x), n++;
  return n >= minCount ? s / n : null;
}

/** Relative change with a floor on the base so a 3 → 30 CCU game doesn't read as +900%. */
export function growth(cur: number | null, prev: number | null, floor = 25): number | null {
  if (cur === null || prev === null) return null;
  return (cur - prev) / Math.max(prev, floor);
}

function chartRanks(charts: Record<string, number[]> | undefined): Map<number, Record<string, number>> {
  const out = new Map<number, Record<string, number>>();
  for (const [sort, ids] of Object.entries(charts ?? {})) {
    ids.forEach((id, i) => {
      let r = out.get(id);
      if (!r) out.set(id, (r = {}));
      r[sort] = i + 1;
    });
  }
  return out;
}

export function computeMetrics(registry: Record<string, GameMeta>, hist: History): Map<number, GameMetrics> {
  const out = new Map<number, GameMetrics>();
  const nowMs = hist.now.getTime();
  const latestRows = new Map<number, PollRow>();
  for (const r of hist.latest?.rows ?? []) latestRows.set(r[0], r);
  const agoRows = new Map<number, PollRow>();
  for (const r of hist.dayAgo?.rows ?? []) agoRows.set(r[0], r);
  const ranksNow = chartRanks(hist.latest?.charts);
  const ranksAgo = chartRanks(hist.dayAgo?.charts);
  const bo = CONFIG.analysis.breakout;

  for (const meta of Object.values(registry)) {
    const hourly = hist.hourly(meta.id);
    const dailyFull = hist.dailyAvg(meta.id);
    const row = latestRows.get(meta.id);
    const hasRecent = row !== undefined || hourly.slice(-48).some((v) => v !== null);
    if (!hasRecent) continue;

    const ccu = row ? row[1] : (hourly.slice().reverse().find((v) => v !== null) ?? 0);
    const last24 = hourly.slice(-24);
    const prev24 = hourly.slice(-48, -24);
    const avg24 = mean(last24, 6);
    const prevAvg24 = mean(prev24, 6);
    const g24 = growth(avg24, prevAvg24);
    const g6 = growth(mean(hourly.slice(-6), 2), mean(hourly.slice(-12, -6), 2));

    // Daily averages; today's partial day is replaced by the trailing-24h mean so it isn't biased by time of day.
    const dailyAvgs = dailyFull.map((d) => d.avg);
    dailyAvgs[dailyAvgs.length - 1] = avg24 ?? dailyAvgs[dailyAvgs.length - 1];
    const avg7 = mean(dailyAvgs.slice(-7), 4);
    const prevAvg7 = mean(dailyAvgs.slice(-14, -7), 4);
    const g7 = growth(avg7, prevAvg7);

    // Latest known counters.
    let up: number | null = row ? row[4] : null;
    let down: number | null = row ? row[5] : null;
    let visits: number | null = row ? row[2] : null;
    let fav: number | null = row ? row[3] : null;
    for (let i = dailyFull.length - 1; i >= 0 && (up === null || visits === null || fav === null); i--) {
      const d = dailyFull[i];
      up ??= d.up;
      down ??= d.down;
      visits ??= d.visits;
      fav ??= d.fav;
    }
    const votes = (up ?? 0) + (down ?? 0);
    const likeRatio = votes >= 100 && up !== null ? up / votes : null;
    const favPer1k = visits && visits >= 1000 && fav !== null ? (fav / visits) * 1000 : null;

    let visitsPerDay: number | null = null;
    const agoRow = agoRows.get(meta.id);
    if (row && agoRow) {
      const days = (Date.parse(hist.latest!.t) - Date.parse(hist.dayAgo!.t)) / 86_400_000;
      if (days > 0.5) visitsPerDay = Math.max(0, (row[2] - agoRow[2]) / days);
    }

    const charts = ranksNow.get(meta.id) ?? {};
    const ago = ranksAgo.get(meta.id) ?? {};
    const rankDelta24h: Record<string, number> = {};
    for (const [s, r] of Object.entries(charts)) if (ago[s]) rankDelta24h[s] = ago[s] - r;
    const momentumPlacements = MOMENTUM_SORTS.filter((s) => charts[s]).length;

    const ageDays = Math.max(0, (nowMs - Date.parse(meta.created)) / 86_400_000);
    const breakout =
      ageDays <= bo.maxAgeDays &&
      ccu >= bo.minCcu &&
      ((g24 !== null && g24 >= bo.minGrowth24h) ||
        (g7 !== null && g7 >= bo.minGrowth7d) ||
        (charts['up-and-coming'] !== undefined && charts['up-and-coming'] <= bo.upAndComingTop));

    out.set(meta.id, {
      id: meta.id,
      ccu,
      avg24,
      prev24: prevAvg24,
      growth24h: g24,
      avg7,
      prev7: prevAvg7,
      growth7d: g7,
      growth6h: g6,
      likeRatio,
      favPer1k,
      visitsPerDay,
      ageDays,
      charts,
      rankDelta24h,
      momentumPlacements,
      hourly,
      daily: dailyFull.map((d, i) => ({ day: d.day, avg: i === dailyFull.length - 1 ? (avg24 ?? d.avg) : d.avg })),
      breakout,
    });
  }
  return out;
}
