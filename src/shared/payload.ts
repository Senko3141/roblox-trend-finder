// The analyzer's output, which is everything the dashboard renders. Keep this file free of Node
// imports: the browser bundle imports it.

import type { Brief } from './types';

export type Stage = 'early-wave' | 'heating-up' | 'crowded' | 'cooling' | 'steady' | 'too-small';
export type Confidence = 'low' | 'medium' | 'high';

export interface ScoreParts {
  momentum: number; // 0–100
  demand: number;
  qualityGap: number;
  openness: number; // 100 - saturation
  opportunity: number;
}

export interface NicheOut {
  key: string;
  label: string;
  definition: string;
  source: 'ai' | 'genre';
  topGenre: string;
  ranked: boolean; // false when below the size floor
  stage: Stage;
  confidence: Confidence;
  scores: ScoreParts | null;
  m: {
    ccuNow: number;
    growth24h: number | null;
    growth7d: number | null;
    activeGames: number;
    newEntrants: number; // active games created within newEntrantDays
    youngShare: number; // share of niche CCU from games younger than youngDays
    cloneShare: number; // share of active games that belong to a clone family
    chartPresence: number; // placements on Up-and-Coming + Top Trending
    leaderLikeRatio: number | null;
    leaderFavPer1k: number | null;
    leaderMedianAgeDays: number | null;
    top1Share: number;
    medianScope: 'small' | 'medium' | 'large' | null;
  };
  members: number[]; // universe ids, by CCU desc (capped)
  series: { hourly: (number | null)[]; daily: { day: string; avg: number }[] };
  families: string[]; // clone family keys present in this niche
  brief?: { generatedAt: string; model: string; stale: boolean; data: Brief };
}

export interface GameOut {
  id: number;
  placeId: number;
  name: string;
  creator: string;
  icon?: string;
  created: string;
  updated: string;
  ageDays: number;
  genre: string;
  subgenre: string;
  niche: string;
  family?: string;
  ccu: number;
  growth24h: number | null;
  growth7d: number | null;
  likeRatio: number | null;
  favPer1k: number | null;
  visitsPerDay: number | null;
  charts: Record<string, number>; // current rank per sort
  rankDelta24h: Record<string, number>; // positive = climbed
  breakout: boolean;
  coreLoop?: string;
  mechanics?: string[];
  scope?: 'small' | 'medium' | 'large';
  spark: (number | null)[]; // last 72h at 2h resolution
}

export interface FamilyOut {
  key: string;
  label: string; // e.g. "Steal a ___"
  source: 'name' | 'ai';
  members: number[]; // the biggest members included in the payload
  size: number; // all members, including ones not shipped
  totalCcu: number;
  newestAgeDays: number;
  newLast14d: number;
  niches: string[];
}

export interface Payload {
  version: 1;
  generatedAt: string;
  demo: boolean;
  historyHours: number;
  trackedGames: number;
  aiEnabled: boolean;
  collector: { lastRunAt?: string; polled?: number; errors: string[] };
  weights: { momentum: number; demand: number; qualityGap: number; openness: number };
  niches: NicheOut[];
  games: Record<string, GameOut>;
  breakouts: number[];
  families: FamilyOut[];
}
