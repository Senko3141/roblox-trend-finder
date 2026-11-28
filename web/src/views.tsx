import { useEffect, useMemo, useRef, useState } from 'react';
import type { FamilyOut, GameOut, NicheOut, Payload, Stage } from '../../src/shared/payload';
import { AreaChart, type Point } from './charts';
import { age, ago, compact, full, gameUrl, growthText, pct, SCOPE_TEXT, STAGES } from './format';
import { Brick, GameIcon, GamesTable, Growth, Stat, StageTag } from './parts';

export interface Ctx {
  p: Payload;
  niches: Map<string, NicheOut>;
  families: Map<string, FamilyOut>;
  query: string;
}

const matches = (q: string, ...texts: (string | undefined)[]) => !q || texts.some((t) => t?.toLowerCase().includes(q));

function useNarrow() {
  const mq = '(max-width: 900px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(mq).matches);
  useEffect(() => {
    const m = window.matchMedia(mq);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

// ---------------------------------------------------------------- niches

type SortBy = 'opportunity' | 'momentum' | 'ccu' | 'qualityGap' | 'openness';
const STAGE_FILTERS: (Stage | 'all')[] = ['all', 'early-wave', 'heating-up', 'steady', 'crowded', 'cooling'];

export function NichesView({ ctx, selected }: { ctx: Ctx; selected: string | null }) {
  const { p, query } = ctx;
  const narrow = useNarrow();
  const [stage, setStage] = useState<Stage | 'all'>('all');
  const [sortBy, setSortBy] = useState<SortBy>('opportunity');
  const [scope, setScope] = useState<'any' | 'small' | 'medium'>('any');
  const [showSmall, setShowSmall] = useState(false);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hasGame = (n: NicheOut) => n.members.some((id) => matches(q, p.games[id]?.name));
    return p.niches
      .filter((n) => showSmall || n.ranked)
      .filter((n) => stage === 'all' || n.stage === stage)
      .filter((n) => scope === 'any' || n.m.medianScope === 'small' || (scope === 'medium' && n.m.medianScope === 'medium'))
      .filter((n) => !q || matches(q, n.label, n.definition, n.key) || hasGame(n))
      .sort((a, b) => {
        const v = (n: NicheOut) => (sortBy === 'ccu' ? n.m.ccuNow : (n.scores?.[sortBy] ?? -1));
        return v(b) - v(a);
      });
  }, [p, query, stage, sortBy, scope, showSmall]);

  const key = selected ?? (narrow ? null : (list[0]?.key ?? null));
  const niche = key ? ctx.niches.get(key) : undefined;

  const early = p.niches.filter((n) => n.stage === 'early-wave');
  const top = p.niches.find((n) => n.ranked);

  return (
    <>
      {!selected && (
        <div className="lede">
          <h1>
            {early.length === 0
              ? 'No niche is in an early wave right now'
              : early.length === 1
                ? '1 niche is in an early wave right now'
                : `${early.length} niches are in an early wave right now`}
          </h1>
          {top && (
            <p>
              Highest opportunity: <a href={`#/n/${encodeURIComponent(top.key)}`}>{top.label}</a> with {compact(top.m.ccuNow)} players,{' '}
              {growthText(top.m.growth7d ?? top.m.growth24h)} over {top.m.growth7d !== null ? '7 days' : '24 hours'} and {top.m.activeGames} active{' '}
              {top.m.activeGames === 1 ? 'game' : 'games'}.
            </p>
          )}
        </div>
      )}
      <div className={`split${key && (selected || !narrow) ? ' has-selection' : ''}`}>
        <aside className="panel list-panel" aria-label="Niches">
          <div className="filters">
            <div className="pills" role="group" aria-label="Filter by stage">
              {STAGE_FILTERS.map((s) => (
                <button key={s} type="button" className="pill" aria-pressed={stage === s} onClick={() => setStage(s)}>
                  {s === 'all' ? 'All' : STAGES[s].label}
                </button>
              ))}
            </div>
            <div className="filter-row">
              <label>
                Sort{' '}
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)}>
                  <option value="opportunity">Opportunity</option>
                  <option value="momentum">Momentum</option>
                  <option value="ccu">Players</option>
                  <option value="qualityGap">Quality gap</option>
                  <option value="openness">Openness</option>
                </select>
              </label>
              <label>
                Build size{' '}
                <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
                  <option value="any">Any</option>
                  <option value="small">Small</option>
                  <option value="medium">Small or medium</option>
                </select>
              </label>
            </div>
            <label className="filter-row">
              <input type="checkbox" checked={showSmall} onChange={(e) => setShowSmall(e.target.checked)} /> Include niches too small to rank
            </label>
          </div>
          {list.length === 0 ? (
            <p className="list-empty">No niches match these filters. Clear the search or pick another stage.</p>
          ) : (
            <ul className="niche-list">
              {list.map((n) => (
                <li key={n.key}>
                  <a
                    className="niche-item"
                    href={`#/n/${encodeURIComponent(n.key)}`}
                    aria-current={n.key === key ? 'true' : undefined}
                    style={{ color: 'inherit', textDecoration: 'none' }}
                  >
                    <Brick score={n.scores?.opportunity ?? null} stage={n.stage} />
                    <span className="niche-item-body">
                      <span className="niche-item-title" style={{ display: 'block' }}>
                        {n.label}
                      </span>
                      <span className="niche-item-stats">
                        <span className="num">{compact(n.m.ccuNow)} players</span>
                        <span>
                          <Growth g={n.m.growth7d ?? n.m.growth24h} /> {n.m.growth7d !== null ? '7d' : '24h'}
                        </span>
                        <span>
                          {n.m.activeGames} {n.m.activeGames === 1 ? 'game' : 'games'}
                        </span>
                      </span>
                      <StageTag stage={n.stage} />
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <div className="panel detail-panel">
          {niche ? <NicheDetail ctx={ctx} n={niche} /> : <p className="list-empty">Pick a niche to see its details.</p>}
        </div>
      </div>
    </>
  );
}

function NicheDetail({ ctx, n }: { ctx: Ctx; n: NicheOut }) {
  const { p } = ctx;
  const [range, setRange] = useState<'7d' | '30d'>('7d');
  const games = n.members.map((id) => p.games[id]).filter((g): g is GameOut => !!g);
  const s = n.scores;
  const confText =
    n.confidence === 'high'
      ? 'High confidence'
      : n.confidence === 'medium'
        ? 'Medium confidence: under a week of history'
        : p.historyHours < 24
          ? 'Low confidence: under a day of history'
          : 'Low confidence: many games here lack growth history';

  const points: Point[] = useMemo(() => {
    if (range === '7d') {
      const end = Math.floor(Date.parse(p.generatedAt) / 3_600_000) * 3_600_000;
      const h = n.series.hourly;
      return h.map((v, i) => ({ t: end - (h.length - 1 - i) * 3_600_000, v }));
    }
    return n.series.daily.map((d) => ({ t: Date.parse(d.day + 'T12:00:00Z'), v: d.avg || null }));
  }, [n, range, p.generatedAt]);

  // When another niche is picked after scrolling down, bring the top of its detail back into view.
  const firstKey = useRef(n.key);
  useEffect(() => {
    if (n.key === firstKey.current) return;
    const el = document.querySelector('.detail-panel');
    if (el && el.getBoundingClientRect().top < 60) el.scrollIntoView({ block: 'start' });
  }, [n.key]);

  return (
    <article className="detail">
      <a className="back btn quiet" href="#/">
        ← All niches
      </a>
      <header className="detail-head">
        <Brick score={s?.opportunity ?? null} stage={n.stage} big />
        <div style={{ minWidth: 0 }}>
          <h2>{n.label}</h2>
          {n.definition && <p>{n.definition}</p>}
          <div className="chips">
            <StageTag stage={n.stage} withHint />
            <span>{confText}</span>
            <span>{n.source === 'ai' ? 'AI-defined niche' : 'Roblox genre (not AI-tagged yet)'}</span>
          </div>
        </div>
      </header>

      {s && (
        <section className="section" aria-labelledby="scores-h">
          <h3 id="scores-h">Why it scores {s.opportunity}</h3>
          <p className="section-note">Each part is a percentile against every ranked niche, so 80 means it beats 80% of them.</p>
          <div className="scores">
            {(
              [
                ['Momentum', 'Growth, share of players in young games, chart placements', s.momentum, p.weights.momentum],
                ['Demand', 'How many players the niche has right now', s.demand, p.weights.demand],
                ['Quality gap', 'Weak likes and favorites among the leaders: players are there, games are weak', s.qualityGap, p.weights.qualityGap],
                ['Openness', 'Few active games, few new entrants, few clones', s.openness, p.weights.openness],
              ] as const
            ).map(([name, hint, v, w]) => (
              <div key={name} style={{ display: 'contents' }}>
                <div className="score-name">
                  {name} <span className="faint" style={{ fontWeight: 400 }}>×{w}</span>
                  <small>{hint}</small>
                </div>
                <div className="score-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label={name}>
                  <div className="score-fill" style={{ width: `${v}%` }} />
                </div>
                <div className="score-val num">{v}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="section" aria-label="Key numbers">
        <div className="stats">
          <Stat label="Players now" value={<span title={full(n.m.ccuNow)}>{compact(n.m.ccuNow)}</span>} />
          <Stat label="24h growth" value={<Growth g={n.m.growth24h} />} />
          <Stat label="7d growth" value={<Growth g={n.m.growth7d} />} />
          <Stat label="Active games" value={n.m.activeGames} title="Games in this niche with at least 50 players" />
          <Stat label="New in 14 days" value={n.m.newEntrants} title="Active games created in the last 14 days" />
          <Stat label="Players in young games" value={pct(n.m.youngShare)} title="Share of the niche's players in games under 60 days old" />
          <Stat label="Clone share" value={pct(n.m.cloneShare)} title="Share of active games that belong to a clone family" />
          <Stat label="Leaders' likes" value={pct(n.m.leaderLikeRatio)} title="Like ratio of the top 5 games, weighted by players" />
          <Stat label="Leaders' fav/1k" value={n.m.leaderFavPer1k === null ? '–' : n.m.leaderFavPer1k.toFixed(1)} title="Median favorites per 1,000 visits among the top 5" />
          <Stat label="Leaders' median age" value={n.m.leaderMedianAgeDays === null ? '–' : age(n.m.leaderMedianAgeDays)} />
          <Stat label="Biggest game's share" value={pct(n.m.top1Share)} />
          <Stat label="Typical build" value={n.m.medianScope ? SCOPE_TEXT[n.m.medianScope] : '–'} title="AI estimate of the effort to ship a competitive version" />
        </div>
      </section>

      <section className="section" aria-labelledby="chart-h">
        <div className="chart-head">
          <h3 id="chart-h">Players in this niche</h3>
          <span className="muted" style={{ fontSize: 13 }}>
            {range === '7d' ? 'Hourly average, last 7 days' : 'Daily average, last 30 days'}
          </span>
          <div className="seg" role="group" aria-label="Time range">
            <button type="button" aria-pressed={range === '7d'} onClick={() => setRange('7d')}>
              7 days
            </button>
            <button type="button" aria-pressed={range === '30d'} onClick={() => setRange('30d')}>
              30 days
            </button>
          </div>
        </div>
        <AreaChart points={points} granularity={range === '7d' ? 'hour' : 'day'} label={`Players in ${n.label}, ${range === '7d' ? 'last 7 days' : 'last 30 days'}`} />
      </section>

      <section className="section" aria-labelledby="brief-h">
        <h3 id="brief-h">Opportunity brief</h3>
        {n.brief ? (
          <Brief b={n.brief} />
        ) : (
          <p className="section-note" style={{ margin: 0 }}>
            {p.aiEnabled
              ? 'No brief yet. Briefs are written for the 10 highest-opportunity niches, up to 3 per run, so this one may arrive in the next hour or two.'
              : 'Briefs need the AI layer. Add ANTHROPIC_API_KEY as a repository secret to turn it on.'}
          </p>
        )}
      </section>

      {n.families.length > 0 && (
        <section className="section" aria-labelledby="fam-h">
          <h3 id="fam-h">Clone families here</h3>
          <div className="chips" style={{ marginTop: 0 }}>
            {n.families.map((k) => {
              const f = ctx.families.get(k);
              return f ? (
                <a key={k} href="#/families" className="tag clone" style={{ fontSize: 13, textDecoration: 'none' }}>
                  {f.label} ({f.size})
                </a>
              ) : null;
            })}
          </div>
        </section>
      )}

      <section className="section" aria-labelledby="games-h">
        <h3 id="games-h">Games in this niche</h3>
        <GamesTable games={games} families={ctx.families} limit={15} />
      </section>
    </article>
  );
}

function Brief({ b }: { b: NonNullable<NicheOut['brief']> }) {
  const d = b.data;
  const list = (title: string, items: string[] | undefined) =>
    items?.length ? (
      <div>
        <h5>{title}</h5>
        <ul>
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <div className="brief">
      <div className="brief-head">
        <h4>{d.headline}</h4>
        <span className={`verdict ${d.verdict}`}>{d.verdict === 'build' ? 'Build' : d.verdict === 'skip' ? 'Skip' : 'Watch'}</span>
      </div>
      <p>{d.whyNow}</p>
      {d.playerFantasy && (
        <p>
          <b>What players are here for:</b> {d.playerFantasy}
        </p>
      )}
      <div className="brief-grid">
        {list('What the leaders share', d.leadersShare)}
        {list('Where they are probably weak', d.likelyWeaknesses)}
        {list('A better version would', d.betterVersion)}
        {list('How to stand out from the copies', d.differentiators)}
        {d.mvpScope && (
          <div>
            <h5>MVP scope</h5>
            <p style={{ margin: 0 }}>
              {SCOPE_TEXT[d.mvpScope.estimate] ?? d.mvpScope.estimate}, {d.mvpScope.timeToMvp}
            </p>
            {d.mvpScope.coreSystems?.length > 0 && <p className="muted" style={{ margin: '4px 0 0' }}>Core systems: {d.mvpScope.coreSystems.join(', ')}</p>}
          </div>
        )}
        {list('Risks', d.risks)}
      </div>
      <p>
        <b>Verdict:</b> {d.verdictReason}
      </p>
      <div className="brief-foot">
        Written by {b.model.replace(/^anthropic:/, '')} {ago(b.generatedAt)}
        {b.stale ? ' (older than 2 days)' : ''}. Weaknesses are hypotheses from ratings and descriptions, not player reviews.
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- breakouts

export function BreakoutsView({ ctx }: { ctx: Ctx }) {
  const q = ctx.query.trim().toLowerCase();
  const games = ctx.p.breakouts.map((id) => ctx.p.games[id]).filter((g): g is GameOut => !!g && matches(q, g.name, g.creator));
  return (
    <>
      <div className="lede">
        <h1>Breakout games</h1>
        <p>
          Games under 60 days old with at least 1,000 players that are growing fast or sit in Up-and-Coming's top 30. These are the waves forming; check
          their niche to see how crowded it already is.
        </p>
      </div>
      {games.length ? (
        <GamesTable games={games} families={ctx.families} niches={ctx.niches} showNiche initialSort="growth24h" limit={60} />
      ) : (
        <p className="panel list-empty">No breakout games {q ? 'match this search' : 'right now'}.</p>
      )}
    </>
  );
}

// ---------------------------------------------------------------- families

export function FamiliesView({ ctx }: { ctx: Ctx }) {
  const q = ctx.query.trim().toLowerCase();
  const fams = ctx.p.families.filter((f) => matches(q, f.label) || f.members.some((id) => matches(q, ctx.p.games[id]?.name)));
  return (
    <>
      <div className="lede">
        <h1>Clone families</h1>
        <p>
          Games that share a name template, like "Steal a ___", or that the AI says copy the same hit. A family adding members every week is a format
          being farmed: that's the signal to build something else, or something clearly better.
        </p>
      </div>
      <div className="panel">
        {fams.length === 0 && <p className="list-empty">No clone families {q ? 'match this search' : 'found yet'}.</p>}
        {fams.map((f) => (
          <section className="family" key={f.key}>
            <div className="family-head">
              <h3>{f.label}</h3>
              <span className="muted num">
                {f.size} games, {compact(f.totalCcu)} players
              </span>
              <span className="muted">
                {f.newLast14d > 0 ? `${f.newLast14d} new in the last 14 days` : 'none new in 14 days'}, newest is {age(f.newestAgeDays)} old
              </span>
              <span className="faint">{f.source === 'ai' ? 'Found by AI' : 'Found by name pattern'}</span>
            </div>
            <div className="family-members">
              {f.members.slice(0, 12).map((id) => {
                const g = ctx.p.games[id];
                if (!g) return null;
                return (
                  <a key={id} className="member" href={gameUrl(g.placeId)} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>
                    <GameIcon src={g.icon} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
                      <span className="game-sub num">
                        {compact(g.ccu)} players, {age(g.ageDays)} old
                      </span>
                    </span>
                  </a>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- about

export function AboutView({ p }: { p: Payload }) {
  const w = p.weights;
  return (
    <div className="panel prose">
      <h2>How the scores work</h2>
      <p>
        Every 30 minutes a GitHub Action reads Roblox's charts and the live player counts of every tracked game, and stores a snapshot. Roblox only
        reports the present, so all growth numbers come from these snapshots: the longer the collector has run, the more the scores mean. Right now
        there are {Math.round(p.historyHours / 24)} days of history across {full(p.trackedGames)} tracked games.
      </p>
      <h3>Niches</h3>
      <p>
        A niche is the core loop players repeat, like base-stealing tycoons or ragdoll physics sandboxes. An AI model tags each game's loop from its
        name and description, which is finer than Roblox's own genres. Until a game is tagged, it sits in its Roblox genre and subgenre.
      </p>
      <h3>Opportunity score</h3>
      <dl>
        <dt>Momentum ×{w.momentum}</dt>
        <dd>7-day player growth (24-hour when there's less history), the share of players in games under 60 days old, and placements on Up-and-Coming and Top Trending.</dd>
        <dt>Demand ×{w.demand}</dt>
        <dd>Players in the niche right now, on a log scale so the biggest niches don't drown everything else.</dd>
        <dt>Quality gap ×{w.qualityGap}</dt>
        <dd>How poorly the top 5 games are rated: like ratio and favorites per 1,000 visits. High means players are there but the games aren't great.</dd>
        <dt>Openness ×{w.openness}</dt>
        <dd>The inverse of saturation: number of active games, games created in the last 14 days, and the share that are clones.</dd>
      </dl>
      <p>Each part is a percentile among ranked niches (at least 500 players), so scores are relative: they say which niches stand out today.</p>
      <h3>Stages</h3>
      <div className="stage-legend">
        {(Object.keys(STAGES) as Stage[]).map((s) => (
          <div key={s} style={{ display: 'contents' }}>
            <StageTag stage={s} />
            <span className="muted">{STAGES[s].hint}</span>
          </div>
        ))}
      </div>
      <h3>What this can't tell you</h3>
      <p>
        No Roblox API exposes revenue, retention or player demographics, and there's no review text, so "where the leaders are weak" in a brief is a
        hypothesis from ratings and descriptions. Sponsored chart slots are ignored as signals. A high score says demand is moving and the field is
        thin; it doesn't say your version will win.
      </p>
      <p className="faint">Weights and thresholds live in src/shared/config.ts.</p>
    </div>
  );
}
