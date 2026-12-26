import type { HitScore, ScenarioScore } from './score';

export interface Totals {
  tipRecall: number;
  tipGhosts: number;
  swaps: number;
  hits: Record<'played' | 'matched' | 'missed' | 'doubles' | 'ghosts', number>;
  kick: Record<'played' | 'matched' | 'missed' | 'doubles' | 'ghosts', number>;
  /** Means over scenarios with stick hits. */
  biasMs: number;
  spreadMs: number;
}

function sumHits(scores: readonly HitScore[]): Totals['hits'] {
  const sum = (key: keyof Totals['hits']) => scores.reduce((total, s) => total + s[key], 0);
  return { played: sum('played'), matched: sum('matched'), missed: sum('missed'), doubles: sum('doubles'), ghosts: sum('ghosts') };
}

export function totals(scores: readonly ScenarioScore[]): Totals {
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
  const timed = scores.filter((s) => s.sticks.matched > 0);
  return {
    tipRecall: scores.reduce((n, s) => n + s.tips.found, 0) / scores.reduce((n, s) => n + s.tips.visible, 0),
    tipGhosts: scores.reduce((n, s) => n + s.tips.ghosts, 0),
    swaps: scores.reduce((n, s) => n + s.tips.swaps, 0),
    hits: sumHits(scores.map((s) => s.sticks)),
    kick: sumHits(scores.map((s) => s.kick)),
    biasMs: mean(timed.map((s) => s.sticks.biasMs)),
    spreadMs: mean(timed.map((s) => s.sticks.spreadMs)),
  };
}

const percent = (value: number) => `${(100 * value).toFixed(1)}%`;

/** `before → after`, or a single value when there is no earlier run or nothing moved. */
function change(now: string, before?: string): string {
  return before === undefined || before === now ? now : `${before} → ${now}`;
}

export function markdown(title: string, scores: readonly ScenarioScore[], before?: readonly ScenarioScore[]): string {
  const lines = [
    `### ${title} (synthetic)`,
    '',
    '| Scenario | Tips found | Error p50 / p95 | Ghost tips | Swaps | Hits | Missed | Double | Ghost | Timing bias / spread | Dynamics |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  const row = (name: string, now: string[], old?: string[]) =>
    lines.push(`| ${[name, ...now.map((cell, i) => change(cell, old?.[i]))].join(' | ')} |`);
  const cells = (s: ScenarioScore) => [
    percent(s.tips.found / s.tips.visible),
    `${percent(s.tips.medianError)} / ${percent(s.tips.p95Error)}`,
    String(s.tips.ghosts),
    String(s.tips.swaps),
    ...hitCells(s.sticks),
  ];
  const hitCells = (h: HitScore) => [
    `${h.matched}/${h.played}`,
    String(h.missed),
    String(h.doubles),
    String(h.ghosts),
    h.matched ? `${h.biasMs.toFixed(0)} / ${h.spreadMs.toFixed(0)} ms` : '–',
    h.matched > 3 ? h.dynamics.toFixed(2) : '–',
  ];
  for (const score of scores) {
    const old = before?.find((b) => b.name === score.name);
    row(score.name, cells(score), old && cells(old));
    if (score.kick.played > 0) {
      row(`${score.name}: kick`, ['', '', '', '', ...hitCells(score.kick)], old && ['', '', '', '', ...hitCells(old.kick)]);
    }
  }
  const totalCells = (list: readonly ScenarioScore[]) => {
    const t = totals(list);
    return [percent(t.tipRecall), '', String(t.tipGhosts), String(t.swaps), `${t.hits.matched}/${t.hits.played}`, String(t.hits.missed), String(t.hits.doubles), String(t.hits.ghosts), `${t.biasMs.toFixed(0)} / ${t.spreadMs.toFixed(0)} ms`, ''];
  };
  row('**All stick hits**', totalCells(scores), before && totalCells(before));
  return lines.join('\n');
}
