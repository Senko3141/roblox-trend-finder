// All the knobs in one place. Tweak these, push, and the next scheduled run uses them.

export const CONFIG = {
  discovery: {
    /** Charts for this combo are fetched every run and recorded with each snapshot (rank history). */
    primary: { device: 'computer', country: 'all' },
    /** Extra device/country combos surface games that only chart on phones or in one region. */
    extraDevices: ['high_end_phone', 'low_end_phone'],
    extraCountries: ['all', 'us', 'br', 'ph'],
    extraEveryHours: 6,
    /**
     * Keyword sweeps through Roblox search find games that never chart (e.g. the 40th copy of a hit).
     * A few keywords per run, rotating, so search load is spread out instead of bursting.
     */
    searchPerRun: 3,
    searchPages: 2, // 40 results per page
    /** Roblox throttles search hard from GitHub's servers; cap it so it can't eat the discovery budget. */
    searchBudgetMs: 45_000,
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
    /*
     * Roblox's games endpoint (50 games per request) tolerates roughly 10 requests a minute from one
     * IP, so it's the scarce resource. Games found in this run's charts or searches are snapshotted
     * for free from the listing (it includes live players and votes); the games API is used for new
     * games, a periodic full refresh (metadata, visits, favorites), and games that aren't listed.
     */
    fullPollEveryHours: 3,
    votesEveryHours: 6,
    /** Polled through the API every run: unlisted games at or above this CCU, or charted in the last `chartRecentHours`. */
    hotMinPlaying: 300,
    chartRecentHours: 24,
    /** Polled every `warmEveryHours`: games with at least this CCU. */
    warmMinPlaying: 30,
    warmEveryHours: 2,
    /** Below warm: every `coldEveryHours`, and dropped after `dropAfterQuietDays` quiet (rediscovery revives them). */
    coldEveryHours: 12,
    dropAfterQuietDays: 14,
    maxGamesPerRun: 6000,
  },
  http: {
    /** Starting gap between requests to one Roblox host; it grows on 429s and shrinks back on success. */
    minGapMs: 250,
    maxGapMs: 8000,
    perHostConcurrency: 2,
    maxRetries: 4,
    timeoutMs: 12_000,
    /** Discovery stops starting requests after this; snapshotting stops at the total budget. */
    discoveryBudgetMs: 3.5 * 60_000,
    totalBudgetMs: 9 * 60_000,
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
