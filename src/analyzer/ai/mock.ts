// A stand-in LLM for the demo and tests: answers the same prompts with keyword rules, so the whole
// pipeline (prompting, parsing, caching, niche creation) runs without an API key.
// Its output is obviously generic and every brief says it's a demo.

import type { LlmClient } from './llm';

const RULES: [RegExp, string, string, string, string[], 'small' | 'medium' | 'large'][] = [
  [/\bsteal\b/i, 'base-steal-tycoon', 'Base-Steal Tycoon', 'Collect income-generating units and steal them from other players’ bases.', ['proximity-stealing', 'idle-income', 'rarity-rolls'], 'small'],
  [/for animals/i, 'throw-for-animals-incremental', 'Throw-for-Animals Incremental', 'Launch or shoot things at animals to earn currency and upgrade range and power.', ['upgrades', 'rebirths', 'idle-income'], 'small'],
  [/ragdoll|crash|destruct|physics/i, 'ragdoll-crash-physics', 'Ragdoll & Crash Physics', 'Cause physics chaos with ragdolls or vehicles and watch the destruction.', ['ragdoll-physics', 'sandbox'], 'medium'],
  [/tower defen[cs]e|\btd\b/i, 'unit-summon-tower-defense', 'Unit-Summon Tower Defense', 'Summon units from banners and place them to hold off waves.', ['gacha-units', 'co-op-waves', 'trading'], 'large'],
  [/battleground|fighting|\bpvp\b/i, 'anime-battlegrounds-pvp', 'Anime Battlegrounds PvP', 'Free-for-all combat with move-set characters inspired by anime.', ['combo-combat', 'ranked-pvp'], 'large'],
  [/\brng\b|aura|roll/i, 'rng-aura-rolling', 'RNG Aura Rolling', 'Roll for rare auras or items and collect the rarest ones.', ['rarity-rolls', 'idle-income'], 'small'],
  [/\bfish/i, 'fishing-collection', 'Fishing Collection', 'Catch fish across zones, sell them and upgrade rods.', ['collection', 'upgrades'], 'medium'],
  [/grow|garden|farm|plant|seed/i, 'grow-and-sell-farming', 'Grow & Sell Farming', 'Plant crops, wait, harvest and sell them to expand the farm.', ['idle-income', 'trading'], 'small'],
  [/obby|parkour|tower of/i, 'stage-obby', 'Stage Obby', 'Jump through obstacle stages to reach the end.', ['obby-stages'], 'small'],
  [/roleplay|\brp\b|life|city|town/i, 'life-sim-roleplay', 'Life-Sim Roleplay', 'Live a pretend life in a town with houses, jobs and vehicles.', ['roleplay', 'housing'], 'large'],
  [/horror|night|forest|survive|survival|killer|murder/i, 'co-op-survival-horror', 'Co-op Survival Horror', 'Survive threats together through nights or rounds.', ['co-op-waves', 'round-based'], 'medium'],
  [/clean|wash/i, 'cleaning-incremental', 'Cleaning Incremental', 'Clean up a space for currency and upgrade tools.', ['upgrades', 'idle-income'], 'small'],
  [/build a|build an/i, 'build-a-thing-sandbox', 'Build-a-Thing Sandbox', 'Build a themed object or place from parts and show it off.', ['building', 'sandbox'], 'medium'],
  [/catalog|avatar|outfit|dress/i, 'avatar-dress-up', 'Avatar Dress-Up', 'Try on and show off avatar items and outfits.', ['avatar-items', 'social'], 'medium'],
  [/soccer|football|basketball|volleyball|sport/i, 'arcade-ball-sports', 'Arcade Ball Sports', 'Fast team ball matches with simplified controls.', ['ranked-pvp', 'team-matches'], 'medium'],
  [/simulator|clicker|click/i, 'clicker-simulator', 'Clicker Simulator', 'Click or swing to earn stats, rebirth and unlock zones.', ['rebirths', 'pets'], 'small'],
  [/tycoon/i, 'classic-tycoon', 'Classic Tycoon', 'Buy droppers and upgrades that build a base and income.', ['idle-income'], 'small'],
  [/shoot|gun|sniper|rivals|fps|war/i, 'arena-shooter', 'Arena Shooter', 'Short-round gun fights in small arenas.', ['ranked-pvp', 'loadouts'], 'large'],
];

interface TagIn {
  id: number;
  name: string;
  genre: string;
  description: string;
}

function tagOne(g: TagIn) {
  const hay = `${g.name} ${g.description}`;
  const nameHit = RULES.find(([re]) => re.test(g.name));
  const hit = nameHit ?? RULES.find(([re]) => re.test(hay));
  if (hit) {
    const [, niche, label, definition, mechanics, scope] = hit;
    const clone = /steal a brainrot|grow a garden/i.exec(g.description)?.[0] ?? null;
    return { id: g.id, niche, newNiche: { label, definition }, coreLoop: definition, mechanics, theme: 'mixed', scope, cloneOf: clone };
  }
  const key = (g.genre.split(' / ')[0] || 'misc').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-') + '-other';
  const k = /^[a-z0-9]+(-[a-z0-9]+)+$/.test(key) ? key : 'misc-other';
  return { id: g.id, niche: k, newNiche: { label: `${g.genre.split(' / ')[0] || 'Misc'} (other)`, definition: 'Games the demo rules could not place.' }, coreLoop: '', mechanics: [], theme: '', scope: 'medium', cloneOf: null };
}

export function mockClient(): LlmClient {
  return {
    name: 'mock',
    async complete({ prompt }) {
      if (prompt.includes('\nGames:\n')) {
        const lines = prompt.split('\nGames:\n')[1].split('\n').filter((l) => l.trim().startsWith('{'));
        return JSON.stringify(lines.map((l) => tagOne(JSON.parse(l) as TagIn)));
      }
      const niche = /^Niche: (.*)$/m.exec(prompt)?.[1] ?? 'this niche';
      const players = /^Players now: (\d+)/m.exec(prompt)?.[1] ?? '?';
      return JSON.stringify({
        headline: `[Demo brief] ${niche.replace(/ \(.*\)$/, '')}`,
        whyNow: `Demo text, not a real analysis. The niche has ${players} players right now; connect ANTHROPIC_API_KEY to get a real brief.`,
        playerFantasy: 'Demo: what players are really here for goes here.',
        leadersShare: ['Demo: shared trait of the leading games', 'Demo: a second shared trait'],
        likelyWeaknesses: ['Demo: a hypothesis about where leaders fall short'],
        betterVersion: ['Demo: a concrete design move', 'Demo: another design move', 'Demo: a third design move'],
        differentiators: ['Demo: a way to stand out from the copies'],
        mvpScope: { estimate: 'small', coreSystems: ['Demo: core system'], timeToMvp: 'Demo estimate' },
        risks: ['Demo: a risk'],
        verdict: 'watch',
        verdictReason: 'Demo brief generated without an AI model.',
      });
    },
  };
}
