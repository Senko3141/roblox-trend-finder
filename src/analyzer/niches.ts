// Groups games into niches (AI core-loop tags, or Roblox genre/subgenre until a game is tagged),
// aggregates each niche, and scores it.
//
// Opportunity = weighted sum of four 0–100 components, each a percentile rank among ranked niches:
//   momentum    how fast the niche is growing, how much of it is young games, chart presence
//   demand      how many players it has right now (log scale)
//   qualityGap  how poorly its leaders are rated (likes, favorites per visit): players there, games weak
//   openness    100 − saturation (active game count, new entrants, share of clones)

import { CONFIG } from '../shared/config';
import type { Confidence, ScoreParts, Stage } from '../shared/payload';
import type { GameMeta, GameTags, NicheDef } from '../shared/types';
import { growth, type GameMetrics } from './metrics';

export interface NicheAgg {
  key: string;
  label: string;
  definition: string;
  source: 'ai' | 'genre';
  topGenre: string;
  members: number[]; // sorted by CCU desc
  ccuNow: number;
  growth24h: number | null;
  growth7d: number | null;
  activeGames: number;
  newEntrants: number;
  youngShare: number;
  cloneShare: number;
  chartPresence: number;
  leaderLikeRatio: number | null;
  leaderFavPer1k: number | null;
  leaderMedianAgeDays: number | null;
  top1Share: number;
  medianScope: 'small' | 'medium' | 'large' | null;
  coverage: number; // share of niche CCU from games with growth data
  hourly: (number | null)[];
  daily: { day: string; avg: number }[];
  families: string[];
  ranked: boolean;
  scores: ScoreParts | null;
  stage: Stage;
  confidence: Confidence;
}

const slug = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'unknown';

export function genreNicheKey(g: GameMeta) {
  return `genre:${slug(g.genre || 'unknown')}/${slug(g.subgenre || 'general')}`;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function nicheOf(g: GameMeta, tags: Record<string, GameTags>): string {
  return tags[String(g.id)]?.niche ?? genreNicheKey(g);
}

export function aggregateNiches(
  registry: Record<string, GameMeta>,
  metrics: Map<number, GameMetrics>,
  tags: Record<string, GameTags>,
  defs: Record<string, NicheDef>,
  familyOf: Map<number, string>,
): NicheAgg[] {
  const a = CONFIG.analysis;
  const groups = new Map<string, number[]>();
  for (const m of metrics.values()) {
    const key = nicheOf(registry[String(m.id)], tags);
    groups.set(key, [...(groups.get(key) ?? []), m.id]);
  }

  const out: NicheAgg[] = [];
  for (const [key, ids] of groups) {
    const ms = ids.map((id) => metrics.get(id)!).sort((x, y) => y.ccu - x.ccu);
    const active = ms.filter((m) => m.ccu >= a.activeMinCcu);
    const ccuNow = ms.reduce((s, m) => s + m.ccu, 0);

    let c24 = 0, p24 = 0, c7 = 0, p7 = 0, covered = 0;
    let has24 = false, has7 = false;
    for (const m of ms) {
      if (m.avg24 !== null && m.prev24 !== null) {
        c24 += m.avg24;
        p24 += m.prev24;
        has24 = true;
        covered += m.ccu;
      }
      if (m.avg7 !== null && m.prev7 !== null) {
        c7 += m.avg7;
        p7 += m.prev7;
        has7 = true;
      }
    }

    const genres = new Map<string, number>();
    for (const m of ms) {
      const g = registry[String(m.id)].genre || 'Unknown';
      genres.set(g, (genres.get(g) ?? 0) + m.ccu);
    }
    const topGenre = [...genres.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'Unknown';

    const youngCcu = ms.filter((m) => m.ageDays <= a.youngDays).reduce((s, m) => s + m.ccu, 0);
    const leaders = active.slice(0, 5);
    let likeW = 0, likeS = 0;
    for (const m of leaders) if (m.likeRatio !== null) (likeS += m.likeRatio * m.ccu), (likeW += m.ccu);
    const scopes = ms
      .slice(0, 10)
      .map((m) => tags[String(m.id)]?.scope)
      .filter((s): s is 'small' | 'medium' | 'large' => !!s);
    const scopeRank = { small: 0, medium: 1, large: 2 } as const;
    const medScope = median(scopes.map((s) => scopeRank[s]));

    const hourly = ms[0].hourly.map((_, i) => {
      let s = 0, any = false;
      for (const m of ms) if (m.hourly[i] !== null) (s += m.hourly[i]!), (any = true);
      return any ? s : null;
    });
    const daily = ms[0].daily.map((d, i) => ({ day: d.day, avg: ms.reduce((s, m) => s + (m.daily[i].avg ?? 0), 0) }));

    const families = [...new Set(ms.map((m) => familyOf.get(m.id)).filter((f): f is string => !!f))];
    const def = defs[key];
    const isAi = !key.startsWith('genre:');
    const sample = registry[String(ms[0].id)];
    out.push({
      key,
      label: def?.label ?? (isAi ? key : `${sample.genre || 'Unknown'} › ${sample.subgenre || 'General'}`),
      definition: def?.definition ?? (isAi ? '' : 'Roblox genre and subgenre (these games are not AI-tagged yet).'),
      source: isAi ? 'ai' : 'genre',
      topGenre,
      members: ms.map((m) => m.id),
      ccuNow,
      growth24h: has24 ? growth(c24, p24, 100) : null,
      growth7d: has7 ? growth(c7, p7, 100) : null,
      activeGames: active.length,
      newEntrants: active.filter((m) => m.ageDays <= a.newEntrantDays).length,
      youngShare: ccuNow ? youngCcu / ccuNow : 0,
      cloneShare: active.length ? active.filter((m) => familyOf.has(m.id)).length / active.length : 0,
      chartPresence: ms.reduce((s, m) => s + m.momentumPlacements, 0),
      leaderLikeRatio: likeW ? likeS / likeW : null,
      leaderFavPer1k: median(leaders.map((m) => m.favPer1k).filter((x): x is number => x !== null)),
      leaderMedianAgeDays: median(leaders.map((m) => m.ageDays)),
      top1Share: ccuNow ? ms[0].ccu / ccuNow : 0,
      medianScope: medScope === null ? null : (['small', 'medium', 'large'] as const)[Math.round(medScope)],
      coverage: ccuNow ? covered / ccuNow : 0,
      hourly,
      daily,
      families,
      ranked: false,
      scores: null,
      stage: 'too-small',
      confidence: 'low',
    });
  }
  return out;
}

/** Percentile rank (0–100) of each value among the non-null values; null → 50 (neutral). */
export function percentiles(values: (number | null)[]): number[] {
  const present = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (present.length <= 1) return values.map(() => 50);
  return values.map((v) => {
    if (v === null) return 50;
    let lo = 0, hi = 0;
    for (const p of present) {
      if (p < v) lo++;
      if (p <= v) hi++;
    }
    const rank = (lo + hi - 1) / 2; // average rank for ties, 0-based
    return (rank / (present.length - 1)) * 100;
  });
}

export function scoreNiches(niches: NicheAgg[], historyHours: number): void {
  const a = CONFIG.analysis;
  const w = a.weights;
  const ranked = niches.filter((n) => n.ccuNow >= a.nicheMinCcu);
  for (const n of niches) n.ranked = ranked.includes(n);

  const growthSignal = ranked.map((n) => n.growth7d ?? n.growth24h);
  const pGrowth = percentiles(growthSignal);
  const pYoung = percentiles(ranked.map((n) => n.youngShare));
  const pChart = percentiles(ranked.map((n) => n.chartPresence));
  const pDemand = percentiles(ranked.map((n) => Math.log10(1 + n.ccuNow)));
  const pLike = percentiles(ranked.map((n) => n.leaderLikeRatio));
  const pFav = percentiles(ranked.map((n) => n.leaderFavPer1k));
  const pActive = percentiles(ranked.map((n) => n.activeGames));
  const pNew = percentiles(ranked.map((n) => n.newEntrants));
  const pClone = percentiles(ranked.map((n) => n.cloneShare));

  const baseConf: Confidence = historyHours < 24 ? 'low' : historyHours < 7 * 24 ? 'medium' : 'high';
  const lower = (c: Confidence): Confidence => (c === 'high' ? 'medium' : 'low');

  ranked.forEach((n, i) => {
    const momentum = 0.45 * pGrowth[i] + 0.25 * pYoung[i] + 0.3 * pChart[i];
    const demand = pDemand[i];
    const qualityGap = 0.6 * (100 - pLike[i]) + 0.4 * (100 - pFav[i]);
    const saturation = 0.4 * pActive[i] + 0.35 * pNew[i] + 0.25 * pClone[i];
    const openness = 100 - saturation;
    const opportunity = w.momentum * momentum + w.demand * demand + w.qualityGap * qualityGap + w.openness * openness;
    n.scores = {
      momentum: Math.round(momentum),
      demand: Math.round(demand),
      qualityGap: Math.round(qualityGap),
      openness: Math.round(openness),
      opportunity: Math.round(opportunity),
    };
    const g = growthSignal[i];
    if (g !== null && g < -0.15) n.stage = 'cooling';
    else if (saturation >= 70) n.stage = 'crowded';
    else if (momentum >= 70 && n.youngShare >= 0.5 && n.newEntrants <= 5 && n.activeGames <= 12) n.stage = 'early-wave';
    else if (momentum >= 65) n.stage = 'heating-up';
    else n.stage = 'steady';
    n.confidence = n.coverage < 0.5 ? lower(baseConf) : baseConf;
  });
}
