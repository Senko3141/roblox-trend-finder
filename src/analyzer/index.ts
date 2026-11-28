// Analyzer entry point: rollups → metrics → AI tagging → clone families → niche scores → AI briefs → payload.
//
//   npm run analyze                    uses ANTHROPIC_API_KEY when set; otherwise genre niches only
//   npm run analyze -- --mock-ai       keyword-rule stand-in for the AI (demo / testing)
//   npm run analyze -- --no-ai         skip AI even when a key is set
//   npm run analyze -- --data <dir>

import { CONFIG } from '../shared/config';
import type { BriefRecord, GameTags, NicheDef } from '../shared/types';
import { dataDirFromArgs, Store } from '../storage/store';
import { briefPrompt, nichesNeedingBriefs, writeBriefs } from './ai/briefs';
import { anthropicClient, type LlmClient } from './ai/llm';
import { mockClient } from './ai/mock';
import { gamesToTag, tagGames } from './ai/tagger';
import { detectFamilies } from './clones';
import { finalizeRollups, loadHistory } from './history';
import { computeMetrics } from './metrics';
import { aggregateNiches, scoreNiches } from './niches';
import { buildPayload, dynamicKeywords, rankBreakouts } from './payload';

const log = (msg: string) => console.log(msg);

async function main() {
  const argv = process.argv.slice(2);
  const store = new Store(dataDirFromArgs());
  const started = Date.now();

  await finalizeRollups(store);
  const hist = await loadHistory(store);
  if (!hist.latest) {
    console.error('[analyze] no snapshots yet; run the collector first');
    process.exitCode = 1;
    return;
  }
  const registry = await store.readRegistry();
  const state = await store.readState();
  const tags = await store.readJson<Record<string, GameTags>>('ai/tags.json', {});
  const defs = await store.readJson<Record<string, NicheDef>>('ai/niches.json', {});
  const briefs = await store.readJson<Record<string, BriefRecord>>('ai/briefs.json', {});
  const demo = (await store.readJson<{ demo?: boolean }>('demo.json', {})).demo === true;

  const metrics = computeMetrics(registry, hist);
  const historyHours = hist.firstSampleAt ? (hist.now.getTime() - Date.parse(hist.firstSampleAt)) / 3_600_000 : 0;
  log(`[analyze] ${metrics.size} games with recent data, ${Math.round(historyHours)}h of history`);

  const aiDeadline = Date.now() + CONFIG.ai.budgetMs;
  let llm: LlmClient | null = null;
  if (argv.includes('--mock-ai')) llm = mockClient();
  else if (!argv.includes('--no-ai') && process.env.ANTHROPIC_API_KEY) {
    llm = anthropicClient(process.env.ANTHROPIC_API_KEY, { timeoutMs: CONFIG.ai.requestTimeoutMs, deadline: aiDeadline });
  }
  const aiErrors: string[] = [];

  if (llm) {
    const todo = gamesToTag(registry, metrics, tags);
    if (todo.length) {
      const r = await tagGames(llm, todo, tags, defs, log, aiDeadline);
      aiErrors.push(...r.errors);
      log(`[ai] tagged ${r.tagged}/${todo.length} games, ${r.newNiches} new niches`);
      await store.writeJson('ai/tags.json', tags);
      await store.writeJson('ai/niches.json', defs, true);
    }
  } else {
    log('[analyze] no AI key: niches fall back to Roblox genre/subgenre');
  }

  const famInput = [...metrics.values()].map((m) => ({
    id: m.id,
    name: registry[String(m.id)].name,
    cloneOf: tags[String(m.id)]?.cloneOf ?? null,
  }));
  const { families, byGame: familyOf } = detectFamilies(famInput, CONFIG.analysis.familyMinMembers);

  const niches = aggregateNiches(registry, metrics, tags, defs, familyOf);
  scoreNiches(niches, historyHours);
  log(`[analyze] ${niches.length} niches (${niches.filter((n) => n.ranked).length} ranked), ${families.length} clone families`);

  if (llm) {
    const familyLabels = new Map(families.map((f) => [f.key, f.label]));
    const todo = nichesNeedingBriefs(niches, briefs, hist.now);
    if (todo.length) {
      aiErrors.push(...(await writeBriefs(llm, todo, briefs, (n) => briefPrompt(n, registry, metrics, tags, familyLabels), log, aiDeadline)));
      await store.writeJson('ai/briefs.json', briefs, true);
    }
  }

  const payload = buildPayload({
    now: hist.now,
    demo,
    historyHours,
    registry,
    metrics,
    tags,
    niches,
    families,
    familyOf,
    briefs,
    state,
    aiEnabled: !!llm,
  });
  payload.collector.errors = [...payload.collector.errors, ...aiErrors];
  await store.writeJson('out/payload.json', payload);

  state.dynamicKeywords = dynamicKeywords(registry, metrics, rankBreakouts(metrics), CONFIG.discovery.dynamicKeywords);
  await store.writeState(state);
  await store.prune(hist.now, CONFIG.retention.pollDays, CONFIG.retention.dailyDays);

  for (const e of aiErrors) console.warn(`[analyze] warning: ${e}`);
  log(
    `[analyze] payload: ${payload.niches.length} niches, ${Object.keys(payload.games).length} games, ` +
      `${payload.breakouts.length} breakouts (${((Date.now() - started) / 1000).toFixed(1)}s)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
