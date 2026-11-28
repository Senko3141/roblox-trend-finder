import { useMemo, useState } from 'react';
import type { FamilyOut, GameOut, NicheOut, Stage } from '../../src/shared/payload';
import { Sparkline } from './charts';
import { age, compact, full, gameUrl, growthDir, growthText, pct, STAGES } from './format';

export function Brick({ score, stage, big = false }: { score: number | null; stage: Stage; big?: boolean }) {
  return (
    <div className={`brick st-${stage}${big ? ' big' : ''}`} aria-label={score === null ? 'Not ranked' : `Opportunity ${score} out of 100`}>
      {score === null ? '–' : score}
    </div>
  );
}

export function StageTag({ stage, withHint = false }: { stage: Stage; withHint?: boolean }) {
  const s = STAGES[stage];
  return (
    <span className={`stage-tag st-${stage}`} title={s.hint}>
      {s.label}
      {withHint && <span className="muted" style={{ fontWeight: 400 }}>{s.hint}</span>}
    </span>
  );
}

export function Growth({ g }: { g: number | null | undefined }) {
  const dir = growthDir(g);
  const glyph = dir === 'up' ? '▲ ' : dir === 'down' ? '▼ ' : '';
  return (
    <span className={`num ${dir === 'flat' ? '' : dir}`}>
      {g === null || g === undefined ? '–' : glyph + growthText(g)}
    </span>
  );
}

export function GameIcon({ src }: { src?: string }) {
  return src ? <img className="game-icon" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="game-icon" />;
}

type SortKey = 'ccu' | 'growth24h' | 'growth7d' | 'likeRatio' | 'favPer1k' | 'ageDays';

const COLS: { key: SortKey; label: string; title: string }[] = [
  { key: 'ccu', label: 'Players', title: 'Players in game right now' },
  { key: 'growth24h', label: '24h', title: 'Average players, last 24 hours vs the 24 before' },
  { key: 'growth7d', label: '7d', title: 'Average players, last 7 days vs the 7 before' },
  { key: 'likeRatio', label: 'Likes', title: 'Share of votes that are likes' },
  { key: 'favPer1k', label: 'Fav/1k', title: 'Favorites per 1,000 visits: how often a visit turns into a fan' },
  { key: 'ageDays', label: 'Age', title: 'Days since the game was created' },
];

export function GamesTable({
  games,
  families,
  niches,
  showNiche = false,
  initialSort = 'ccu',
  limit = 40,
}: {
  games: GameOut[];
  families: Map<string, FamilyOut>;
  niches?: Map<string, NicheOut>;
  showNiche?: boolean;
  initialSort?: SortKey;
  limit?: number;
}) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: initialSort, dir: -1 });
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const v = (g: GameOut) => g[sort.key] ?? (sort.dir === -1 ? -Infinity : Infinity);
    return [...games].sort((a, b) => (v(a) - v(b)) * sort.dir);
  }, [games, sort]);
  const shown = all ? rows : rows.slice(0, limit);
  const toggle = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === -1 ? 1 : -1 } : { key, dir: key === 'ageDays' ? 1 : -1 }));

  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Game</th>
              {showNiche && <th>Niche</th>}
              {COLS.map((c) => (
                <th key={c.key} className="r" title={c.title} aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  <button type="button" onClick={() => toggle(c.key)}>
                    {c.label}
                  </button>
                </th>
              ))}
              <th title="Current rank on Roblox's Up-and-Coming / Top Trending charts">Charts</th>
              <th>Last 3 days</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => {
              const fam = g.family ? families.get(g.family) : undefined;
              const n = niches?.get(g.niche);
              return (
                <tr key={g.id}>
                  <td>
                    <div className="game-cell">
                      <GameIcon src={g.icon} />
                      <div style={{ minWidth: 0 }}>
                        <a className="game-name" href={gameUrl(g.placeId)} target="_blank" rel="noreferrer">
                          {g.name}
                        </a>
                        <div className="game-sub">
                          {g.creator}
                          {fam && (
                            <>
                              {' '}
                              <span className="tag clone" title={`Part of a clone family of ${fam.size} games`}>
                                {fam.label}
                              </span>
                            </>
                          )}
                          {g.breakout && (
                            <>
                              {' '}
                              <span className="tag">Breakout</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  {showNiche && (
                    <td>
                      <a href={`#/n/${encodeURIComponent(g.niche)}`}>{n?.label ?? g.niche}</a>
                    </td>
                  )}
                  <td className="r num" title={full(g.ccu)}>
                    {compact(g.ccu)}
                  </td>
                  <td className="r">
                    <Growth g={g.growth24h} />
                  </td>
                  <td className="r">{g.ageDays < 14 && (g.growth7d ?? 0) > 9.99 ? <span className="faint">New</span> : <Growth g={g.growth7d} />}</td>
                  <td className="r num">{pct(g.likeRatio)}</td>
                  <td className="r num">{g.favPer1k === null ? '–' : g.favPer1k.toFixed(1)}</td>
                  <td className="r num">{age(g.ageDays)}</td>
                  <td>
                    <ChartRanks g={g} />
                  </td>
                  <td>
                    <Sparkline values={g.spark} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button type="button" className="btn quiet" onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer' : `Show all ${rows.length} games`}
        </button>
      )}
    </>
  );
}

function ChartRanks({ g }: { g: GameOut }) {
  const parts: string[] = [];
  const u = g.charts['up-and-coming'];
  const t = g.charts['top-trending'];
  if (u) parts.push(`Up-and-Coming #${u}${g.rankDelta24h['up-and-coming'] ? ` (${g.rankDelta24h['up-and-coming'] > 0 ? '+' : ''}${g.rankDelta24h['up-and-coming']})` : ''}`);
  if (t) parts.push(`Trending #${t}${g.rankDelta24h['top-trending'] ? ` (${g.rankDelta24h['top-trending'] > 0 ? '+' : ''}${g.rankDelta24h['top-trending']})` : ''}`);
  if (!parts.length) return <span className="faint">–</span>;
  return (
    <span className="game-sub" style={{ whiteSpace: 'nowrap' }}>
      {parts.map((p) => (
        <div key={p}>{p}</div>
      ))}
    </span>
  );
}

export function Stat({ label, value, title }: { label: string; value: React.ReactNode; title?: string }) {
  return (
    <div className="stat" title={title}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
