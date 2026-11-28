import type { Stage } from '../../src/shared/payload';

export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  const a = Math.abs(n);
  if (a < 1000) return String(Math.round(n));
  if (a < 10_000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  if (a < 1_000_000) return Math.round(n / 1000) + 'K';
  if (a < 10_000_000) return (n / 1_000_000).toFixed(2).replace(/0$/, '').replace(/\.0$/, '') + 'M';
  if (a < 1_000_000_000) return (n / 1_000_000).toFixed(0) + 'M';
  return (n / 1_000_000_000).toFixed(1).replace(/\.0$/, '') + 'B';
}

export function full(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  return Math.round(n).toLocaleString('en-US');
}

/** Growth as a signed percentage; very large values (a new game ramping up) are capped. */
export function growthText(g: number | null | undefined): string {
  if (g === null || g === undefined || !Number.isFinite(g)) return '–';
  if (g > 9.99) return '>+999%';
  const p = Math.round(g * 100);
  return `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)}%`;
}

export function growthDir(g: number | null | undefined): 'up' | 'down' | 'flat' {
  if (g === null || g === undefined) return 'flat';
  if (g > 0.03) return 'up';
  if (g < -0.03) return 'down';
  return 'flat';
}

export function pct(x: number | null | undefined, digits = 0): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–';
  return `${(x * 100).toFixed(digits)}%`;
}

export function age(days: number): string {
  if (days < 1) return `${Math.max(1, Math.round(days * 24))}h`;
  if (days < 60) return `${Math.round(days)}d`;
  if (days < 730) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(0)}y`;
}

export function ago(iso: string | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function historyText(hours: number): string {
  if (hours < 48) return `${Math.round(hours)} hours`;
  return `${Math.round(hours / 24)} days`;
}

export const STAGES: Record<Stage, { label: string; hint: string }> = {
  'early-wave': { label: 'Early wave', hint: 'Growing fast, mostly young games, few competitors yet' },
  'heating-up': { label: 'Heating up', hint: 'Strong momentum and new games are piling in' },
  crowded: { label: 'Crowded', hint: 'Lots of active games, new entrants and clones' },
  cooling: { label: 'Cooling', hint: 'Player count is falling' },
  steady: { label: 'Steady', hint: 'No strong movement either way' },
  'too-small': { label: 'Too small', hint: 'Under the player floor, so not ranked' },
};

export const SCOPE_TEXT = { small: 'Small build', medium: 'Medium build', large: 'Large build' } as const;

export const SORT_LABELS: Record<string, string> = {
  'up-and-coming': 'Up-and-Coming',
  'top-trending': 'Top Trending',
  'top-playing-now': 'Top Playing Now',
  'top-earning': 'Top Earning',
};

export const gameUrl = (placeId: number) => `https://www.roblox.com/games/${placeId}`;
