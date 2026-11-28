import { CONFIG } from '../shared/config';
import type { FamilyOut, GameOut, NicheOut, Payload } from '../shared/payload';
import type { BriefRecord, CollectorState, GameMeta, GameTags } from '../shared/types';
import type { Family } from './clones';
import { normalizeName } from './clones';
import type { GameMetrics } from './metrics';
import type { NicheAgg } from './niches';
import { nicheOf } from './niches';

const NICHE_MEMBERS = 40;
const UNRANKED_NICHES = 80;

function spark(hourly: (number | null)[]): (number | null)[] {
  const last = hourly.slice(-72);
  const out: (number | null)[] = [];
  for (let i = 0; i < last.length; i += 2) {
    const pair = [last[i], last[i + 1]].filter((v): v is number => v !== null && v !== undefined);
    out.push(pair.length ? Math.round(pair.reduce((a, b) => a + b, 0) / pair.length) : null);
  }
  return out;
}

export function rankBreakouts(metrics: Map<number, GameMetrics>): number[] {
  return [...metrics.values()]
    .filter((m) => m.breakout)
    .sort((a, b) => {
      const s = (m: GameMetrics) => (1 + Math.max(0, m.growth24h ?? m.growth7d ?? 0.3)) * Math.log10(10 + m.ccu);
      return s(b) - s(a);
    })
    .slice(0, 80)
    .map((m) => m.id);
}

export function buildPayload(args: {
  now: Date;
  demo: boolean;
  historyHours: number;
  registry: Record<string, GameMeta>;
  metrics: Map<number, GameMetrics>;
  tags: Record<string, GameTags>;
  niches: NicheAgg[];
  families: Family[];
  familyOf: Map<number, string>;
  briefs: Record<string, BriefRecord>;
  state: CollectorState;
  aiEnabled: boolean;
}): Payload {
  const { now, registry, metrics, tags, niches, families, familyOf, briefs } = args;

  const ranked = niches.filter((n) => n.ranked).sort((a, b) => b.scores!.opportunity - a.scores!.opportunity);
  const unranked = niches.filter((n) => !n.ranked).sort((a, b) => b.ccuNow - a.ccuNow).slice(0, UNRANKED_NICHES);
  const shownNiches = [...ranked, ...unranked];

  const nicheOut: NicheOut[] = shownNiches.map((n) => {
    const b = briefs[n.key];
    return {
      key: n.key,
      label: n.label,
      definition: n.definition,
      source: n.source,
      topGenre: n.topGenre,
      ranked: n.ranked,
      stage: n.ranked ? n.stage : 'too-small',
      confidence: n.confidence,
      scores: n.scores,
      m: {
        ccuNow: n.ccuNow,
        growth24h: n.growth24h,
        growth7d: n.growth7d,
        activeGames: n.activeGames,
        newEntrants: n.newEntrants,
        youngShare: n.youngShare,
        cloneShare: n.cloneShare,
        chartPresence: n.chartPresence,
        leaderLikeRatio: n.leaderLikeRatio,
        leaderFavPer1k: n.leaderFavPer1k,
        leaderMedianAgeDays: n.leaderMedianAgeDays,
        top1Share: n.top1Share,
        medianScope: n.medianScope,
      },
      members: n.members.slice(0, NICHE_MEMBERS),
      series: { hourly: n.hourly.slice(-168), daily: n.daily.slice(-30) },
      families: n.families,
      brief: b
        ? { generatedAt: b.generatedAt, model: b.model, stale: (now.getTime() - Date.parse(b.generatedAt)) / 3_600_000 > 48, data: b.brief }
        : undefined,
    };
  });

  const breakouts = rankBreakouts(metrics);

  // Which games ship in the payload: breakouts, niche members, clone families, then the biggest games.
  const want: number[] = [...breakouts];
  for (const n of nicheOut) want.push(...n.members);
  for (const f of families) want.push(...[...f.members].sort((a, b) => (metrics.get(b)?.ccu ?? 0) - (metrics.get(a)?.ccu ?? 0)).slice(0, 25));
  want.push(...[...metrics.values()].sort((a, b) => b.ccu - a.ccu).slice(0, 300).map((m) => m.id));
  const ids = [...new Set(want)].filter((id) => metrics.has(id)).slice(0, CONFIG.analysis.payloadMaxGames);
  const breakoutSet = new Set(breakouts);

  const games: Record<string, GameOut> = {};
  for (const id of ids) {
    const g = registry[String(id)];
    const m = metrics.get(id)!;
    const t = tags[String(id)];
    games[id] = {
      id,
      placeId: g.placeId,
      name: g.name,
      creator: g.creator.name,
      icon: g.iconUrl,
      created: g.created,
      updated: g.updated,
      ageDays: Math.round(m.ageDays * 10) / 10,
      genre: g.genre,
      subgenre: g.subgenre,
      niche: nicheOf(g, tags),
      family: familyOf.get(id),
      ccu: m.ccu,
      growth24h: m.growth24h,
      growth7d: m.growth7d,
      likeRatio: m.likeRatio,
      favPer1k: m.favPer1k,
      visitsPerDay: m.visitsPerDay,
      charts: m.charts,
      rankDelta24h: m.rankDelta24h,
      breakout: breakoutSet.has(id),
      coreLoop: t?.coreLoop || undefined,
      mechanics: t?.mechanics?.length ? t.mechanics : undefined,
      scope: t?.scope,
      spark: spark(m.hourly),
    };
  }

  const familyOut: FamilyOut[] = families
    .map((f) => {
      const ms = f.members.map((id) => metrics.get(id)).filter((m): m is GameMetrics => !!m);
      const sorted = [...f.members].sort((a, b) => (metrics.get(b)?.ccu ?? 0) - (metrics.get(a)?.ccu ?? 0));
      return {
        key: f.key,
        label: f.label,
        source: f.source,
        members: sorted.filter((id) => games[id]).slice(0, 25),
        totalCcu: ms.reduce((s, m) => s + m.ccu, 0),
        newestAgeDays: Math.round(Math.min(...ms.map((m) => m.ageDays))),
        newLast14d: ms.filter((m) => m.ageDays <= 14).length,
        niches: [...new Set(f.members.map((id) => nicheOf(registry[String(id)], tags)))],
        size: f.members.length,
      };
    })
    .sort((a, b) => b.totalCcu - a.totalCcu);

  return {
    version: 1,
    generatedAt: now.toISOString(),
    demo: args.demo,
    historyHours: Math.round(args.historyHours * 10) / 10,
    trackedGames: Object.keys(registry).length,
    aiEnabled: args.aiEnabled,
    collector: { lastRunAt: args.state.lastRunAt, polled: args.state.lastRun?.polled, errors: args.state.lastRun?.errors ?? [] },
    weights: { ...CONFIG.analysis.weights },
    niches: nicheOut,
    games,
    breakouts: breakouts.filter((id) => games[id]),
    families: familyOut,
  };
}

const GENERIC = new Set([
  'game', 'games', 'simulator', 'tycoon', 'obby', 'roblox', 'world', 'the', 'and', 'for', 'with', 'your', 'from', 'into',
  'super', 'mega', 'ultimate', 'best', 'real', 'realistic', 'online', 'story', 'life', 'battle', 'battles',
]);

/** Distinctive words from rising games' names, searched next sweep to find their copies. */
export function dynamicKeywords(registry: Record<string, GameMeta>, metrics: Map<number, GameMetrics>, breakouts: number[], n: number): string[] {
  const counts = new Map<string, number>();
  const rising = new Set(breakouts);
  for (const m of metrics.values()) if (m.charts['up-and-coming'] && m.charts['up-and-coming'] <= 40) rising.add(m.id);
  for (const id of rising) {
    const toks = new Set(normalizeName(registry[String(id)]?.name ?? '').filter((w) => w.length >= 4 && !GENERIC.has(w)));
    for (const w of toks) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([w]) => w);
}
