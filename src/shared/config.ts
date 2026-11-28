// All the knobs in one place. Tweak these, push, and the next scheduled run uses them.

export const CONFIG = {
  discovery: {
    /** Charts for this combo are fetched every run and recorded with each snapshot (rank history). */
    primary: { device: 'computer', country: 'all' },
    /** Extra device/country combos surface games that only chart on phones or in one region. */
    extraDevices: ['high_end_phone', 'low_end_phone', 'console', 'high_end_tablet'],
    extraCountries: ['all', 'us', 'br', 'ph', 'id', 'mx', 'gb'],
    extraEveryHours: 6,
    /** Keyword sweeps through Roblox search find games that never chart (e.g. the 40th copy of a hit). */
    searchEveryHours: 24,
    searchPages: 2, // 40 results per page
    searchKeywords: [
      'tycoon', 'simulator', 'incremental', 'idle', 'rng', 'obby', 'tower defense', 'battlegrounds',
      'horror', 'survival', 'escape', 'roleplay', 'shooter', 'pvp', 'fps', 'racing', 'sports',
      'soccer', 'basketball', 'fishing', 'farm', 'grow', 'steal', 'pets', 'anime', 'ragdoll', 'physics',
      'puzzle', 'parkour', 'dungeon', 'rpg', 'open world', 'story', 'co-op', 'party games', 'merge',
      'brainrot', 'mining', 'cooking', 'restaurant', 'zombie', 'sandbox', 'driving', 'car', 'plane',
    ],
    /** How many keywords the analyzer suggests from rising games' names (copycat hunting). */
    dynamicKeywords: 20,
  },
  polling: {
    /** Polled every run: games with at least this CCU, or charted in the last `chartRecentHours`. */
    hotMinPlaying: 100,
    chartRecentHours: 72,
    /** Polled every `warmEveryHours`: games with at least this CCU. */
    warmMinPlaying: 10,
    warmEveryHours: 3,
    /** Below warm: once a day, and dropped entirely after `dropAfterQuietDays` (rediscovery revives them). */
    coldEveryHours: 24,
    dropAfterQuietDays: 14,
    maxGamesPerRun: 9000,
  },
  http: {
    concurrency: 3,
    minDelayMs: 120,
    maxRetries: 5,
    /** Stop optional work (extra discovery, search) after this long so the job fits the 15-minute runner cap. */
    discoveryBudgetMs: 6 * 60_000,
    totalBudgetMs: 10 * 60_000,
  },
  retention: {
    pollDays: 3, // raw 30-minute snapshots (the daily files keep hourly averages)
    dailyDays: 400,
  },
  analysis: {
    /** A game counts as active in its niche at or above this CCU. */
    activeMinCcu: 50,
    /** Niches below this total CCU are listed but not ranked. */
    nicheMinCcu: 500,
    youngDays: 60,
    newEntrantDays: 14,
    breakout: { maxAgeDays: 60, minCcu: 1000, minGrowth24h: 0.5, minGrowth7d: 1.0, upAndComingTop: 30 },
    /** Opportunity = weighted sum of these 0–100 components (they should add to 1). */
    weights: { momentum: 0.35, demand: 0.2, qualityGap: 0.2, openness: 0.25 },
    payloadMaxGames: 1600,
    familyMinMembers: 3,
  },
  ai: {
    tagModel: process.env.TAG_MODEL || 'claude-haiku-5-5',
    briefModel: process.env.BRIEF_MODEL || 'claude-sonnet-5-5',
    /** Only games at or above this CCU (or charted / breaking out) get tagged. */
    minPlayingToTag: 50,
    maxTagPerRun: 150,
    tagBatch: 25,
    briefTopNiches: 10,
    briefsPerRun: 3,
    briefMaxAgeHours: 24,
  },
} as const;

/** Chart sorts we read as momentum signals (others are still used for discovery). */
export const MOMENTUM_SORTS = ['up-and-coming', 'top-trending'] as const;
