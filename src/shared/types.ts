// Types shared by the collector, analyzer and dashboard.

/** Everything we know about a game that isn't a time series. Stored in data/registry.json.gz. */
export interface GameMeta {
  id: number; // universe id
  placeId: number; // root place id (used for roblox.com/games/<placeId> links)
  name: string;
  description: string; // truncated
  descHash: string;
  creator: { id: number; name: string; type: string };
  created: string; // ISO
  updated: string; // ISO, last publish
  genre: string; // Roblox genre_l1 ("" when unset)
  subgenre: string; // Roblox genre_l2 ("" when unset)
  maxPlayers: number;
  price: number | null; // paid access price in Robux, null when free
  firstSeen: string; // when discovery first found it
  lastSeen: string; // last time discovery (charts/search) returned it
  lastChartedAt?: string; // last time it appeared on any chart
  lastPolled?: string; // last time we recorded its player count (from a listing or the games API)
  lastPlaying?: number;
  lastFullPoll?: string; // last time the games API returned it (metadata, visits, favorites)
  lastVisits?: number;
  lastFav?: number;
  lastUp?: number | null;
  lastDown?: number | null;
  lastVotesAt?: string;
  quietSince?: string; // first poll it dropped below the warm threshold (cleared when it recovers)
  sources: string[]; // where discovery found it, most recent first (capped)
  iconUrl?: string;
  iconFetchedAt?: string;
}

export type Registry = Record<string, GameMeta>;

/** One row per polled game: [id, playing, visits, favorites, upVotes, downVotes]. */
export type PollRow = [number, number, number, number, number | null, number | null];

/** One collector run. Stored in data/polls/YYYY-MM-DD/HHMM.json.gz. */
export interface PollFile {
  t: string; // ISO time of the run
  rows: PollRow[];
  /** Chart placements for the primary device/country combo: sortId -> universe ids in rank order (sponsored removed). */
  charts: Record<string, number[]>;
  sponsored: number[];
}

/** Per-game rollup for one UTC day. */
export interface DailyGame {
  h: (number | null)[]; // 24 hourly average CCUs (UTC hours), null where not polled
  avg: number; // average CCU over the samples that day
  peak: number;
  n: number; // number of samples
  visits: number; // last value that day
  fav: number;
  up: number | null;
  down: number | null;
  chart?: Record<string, number>; // best (lowest) 1-based rank per chart sort that day
}

export interface DailyFile {
  day: string; // YYYY-MM-DD (UTC)
  final: boolean; // false while the day is still in progress
  games: Record<string, DailyGame>;
}

export interface CollectorState {
  runs: number;
  lastRunAt?: string;
  lastExtraDiscoveryAt?: string;
  lastSearchAt?: string;
  /** Position in the rotating keyword list. */
  searchCursor?: number;
  /** Keywords the analyzer wants searched next sweep (distinctive words from rising games' names). */
  dynamicKeywords: string[];
  lastRun?: RunReport;
}

export interface RunReport {
  at: string;
  durationMs: number;
  requests: number;
  retries: number;
  failures: number;
  rateLimited: number;
  timeouts?: number;
  hosts?: string;
  discovered: number;
  newGames: number;
  polled: number;
  errors: string[];
}

/** AI (or mock) classification of one game. Stored in data/ai/tags.json. */
export interface GameTags {
  descHash: string;
  nameAtTag: string;
  niche: string; // niche key
  coreLoop: string;
  mechanics: string[];
  theme: string;
  scope: 'small' | 'medium' | 'large';
  cloneOf: string | null;
  taggedAt: string;
  model: string;
}

export interface NicheDef {
  key: string;
  label: string;
  definition: string;
  createdAt: string;
}

export interface Brief {
  headline: string;
  whyNow: string;
  playerFantasy: string;
  leadersShare: string[];
  likelyWeaknesses: string[];
  betterVersion: string[];
  differentiators: string[];
  mvpScope: { estimate: 'small' | 'medium' | 'large'; coreSystems: string[]; timeToMvp: string };
  risks: string[];
  verdict: 'build' | 'watch' | 'skip';
  verdictReason: string;
}

export interface BriefRecord {
  generatedAt: string;
  model: string;
  inputsKey: string; // what the brief was based on; a change triggers regeneration
  brief: Brief;
}
