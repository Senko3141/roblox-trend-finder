import type { DailyFile, DailyGame, PollFile } from '../shared/types';

/** Collapse one UTC day's snapshots into per-game hourly averages plus end-of-day counters. */
export function rollupDay(day: string, polls: PollFile[], final: boolean): DailyFile {
  const acc = new Map<
    number,
    { hs: number[]; hn: number[]; sum: number; n: number; peak: number; last: [number, number, number | null, number | null]; lastT: string }
  >();
  const chartBest = new Map<number, Record<string, number>>();

  for (const poll of polls) {
    if (poll.t.slice(0, 10) !== day) continue;
    const hour = new Date(poll.t).getUTCHours();
    for (const [id, playing, visits, fav, up, down] of poll.rows) {
      let a = acc.get(id);
      if (!a) {
        a = { hs: new Array(24).fill(0), hn: new Array(24).fill(0), sum: 0, n: 0, peak: 0, last: [visits, fav, up, down], lastT: '' };
        acc.set(id, a);
      }
      a.hs[hour] += playing;
      a.hn[hour] += 1;
      a.sum += playing;
      a.n += 1;
      if (playing > a.peak) a.peak = playing;
      if (poll.t >= a.lastT) {
        a.lastT = poll.t;
        a.last = [visits, fav, up ?? a.last[2], down ?? a.last[3]];
      }
    }
    for (const [sortId, ids] of Object.entries(poll.charts ?? {})) {
      ids.forEach((id, idx) => {
        const rank = idx + 1;
        let rec = chartBest.get(id);
        if (!rec) chartBest.set(id, (rec = {}));
        if (!rec[sortId] || rank < rec[sortId]) rec[sortId] = rank;
      });
    }
  }

  const games: Record<string, DailyGame> = {};
  for (const [id, a] of acc) {
    const g: DailyGame = {
      h: a.hs.map((s, i) => (a.hn[i] ? Math.round(s / a.hn[i]) : null)),
      avg: Math.round(a.sum / a.n),
      peak: a.peak,
      n: a.n,
      visits: a.last[0],
      fav: a.last[1],
      up: a.last[2],
      down: a.last[3],
    };
    const c = chartBest.get(id);
    if (c) g.chart = c;
    games[id] = g;
  }
  return { day, final, games };
}
