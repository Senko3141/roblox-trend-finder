// Clone-family detection from game names. A family is a name template shared by at least
// `familyMinMembers` games: "Steal a ___", "___ For Animals", "Find the ___", "Build a ___".
//
// Every name generates its candidate templates (one 1–3 word span replaced by a wildcard), the
// templates that enough distinct games share become families, and each game is assigned to its
// most specific family. The AI tagger's `cloneOf` adds families the names don't reveal.

const STOP = new Set(['a', 'the', 'for', 'of', 'in', 'on', 'to', 'and', 'your', 'my', 'be', 'with', 'or', 'vs', 'at', 'is', 'it', 'you', 'but']);
// Words that are noise in Roblox titles: update tags, events, hype words.
const NOISE = new Set([
  'upd', 'update', 'updated', 'new', 'event', 'events', 'sale', 'beta', 'alpha', 'release', 'released', 'free', 'now', 'hot',
  'x2', '2x', 'x3', '3x', 'x5', '5x', 'x10', '10x', 'luck', 'admin', 'abuse', 'part', 'season', 'v1', 'v2', 'v3', 'official',
  'halloween', 'christmas', 'xmas', 'winter', 'summer', 'easter', 'thanksgiving', 'turkey', 'valentines', 'spooky', 'fall',
  'early', 'access', 'testing', 'test', 'demo', 'remastered', 'classic', 'og', 'legacy', 'reborn',
]);

export function normalizeName(name: string): string[] {
  const cleaned = name
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|【[^】]*】/g, ' ') // bracketed update tags
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ') // emojis, punctuation
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned
    .split(' ')
    .filter((w) => w && !NOISE.has(w) && !/^\d+(\.\d+)?$/.test(w))
    .map((w) => (w === 'an' ? 'a' : w));
}

/** All templates for a token list: one contiguous span of 1–3 tokens replaced by "___". */
export function templatesFor(tokens: string[]): string[] {
  const n = tokens.length;
  if (n < 2 || n > 8) return [];
  const out = new Set<string>();
  for (let len = 1; len <= Math.min(3, n - 1); len++) {
    for (let i = 0; i + len <= n; i++) {
      const fixed = [...tokens.slice(0, i), ...tokens.slice(i + len)];
      if (fixed.length < 2) continue;
      if (!fixed.some((w) => !STOP.has(w) && w.length > 2)) continue;
      // A wildcard has to stand for a content word, not just an article.
      if (tokens.slice(i, i + len).every((w) => STOP.has(w))) continue;
      out.add([...tokens.slice(0, i), '___', ...tokens.slice(i + len)].join(' '));
    }
  }
  return [...out];
}

export function templateLabel(t: string): string {
  return t
    .split(' ')
    .map((w, i) => (w === '___' || (STOP.has(w) && i > 0) ? w : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

function specificity(t: string): number {
  return t.split(' ').filter((w) => w !== '___' && !STOP.has(w)).length;
}

export interface Family {
  key: string;
  label: string;
  source: 'name' | 'ai';
  members: number[];
}

export function detectFamilies(
  games: { id: number; name: string; cloneOf?: string | null }[],
  minMembers: number,
): { families: Family[]; byGame: Map<number, string> } {
  const tokensById = new Map<number, string[]>();
  const index = new Map<string, Set<number>>();
  for (const g of games) {
    const toks = normalizeName(g.name);
    tokensById.set(g.id, toks);
    for (const t of templatesFor(toks)) {
      let s = index.get(t);
      if (!s) index.set(t, (s = new Set()));
      s.add(g.id);
    }
  }

  // Families must contain several *different* titles, not one title re-uploaded.
  const candidates = [...index.entries()]
    .map(([t, ids]) => {
      const distinct = new Set([...ids].map((id) => tokensById.get(id)!.join(' ')));
      return { t, ids, distinct: distinct.size };
    })
    .filter((c) => c.distinct >= minMembers)
    .sort((a, b) => specificity(b.t) - specificity(a.t) || b.distinct - a.distinct || a.t.localeCompare(b.t));

  const byGame = new Map<number, string>();
  const families: Family[] = [];
  for (const c of candidates) {
    const free = [...c.ids].filter((id) => !byGame.has(id));
    const freeDistinct = new Set(free.map((id) => tokensById.get(id)!.join(' ')));
    if (freeDistinct.size < minMembers) continue;
    const key = `name:${c.t}`;
    for (const id of free) byGame.set(id, key);
    families.push({ key, label: templateLabel(c.t), source: 'name', members: free });
  }

  // AI hints: several games the tagger says copy the same title.
  const byCloneOf = new Map<string, number[]>();
  for (const g of games) {
    if (!g.cloneOf || byGame.has(g.id)) continue;
    const k = g.cloneOf.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (!k) continue;
    byCloneOf.set(k, [...(byCloneOf.get(k) ?? []), g.id]);
  }
  for (const [k, ids] of byCloneOf) {
    if (ids.length < minMembers) continue;
    const key = `ai:${k}`;
    const original = games.find((g) => g.cloneOf && g.cloneOf.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === k)!.cloneOf!;
    for (const id of ids) byGame.set(id, key);
    families.push({ key, label: `Copies of ${original}`, source: 'ai', members: ids });
  }

  return { families, byGame };
}
