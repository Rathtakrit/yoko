import type { ZoneId } from '../core';
import { isHidden, strokeSpeed, tipAt, type TipState } from './motion';
import { SCAN, type Pipeline, type PlayedHit, type TipReport } from './pipeline';
import { listFrames, SceneRenderer, type Scene } from './render';
import { bright, type Scenario } from './scenarios';

/** All distances are in stage heights, so 0.01 is about 1.3 cm at the player. */
const TIP_TOLERANCE = 0.05;
const GHOST_TIP_DISTANCE = 0.09;
const HIT_WINDOW_MS = 110;
const DOUBLE_WINDOW_MS = 170;

export interface TipScore {
  /** Tip sightings that were possible, and how many the tracker placed correctly. */
  visible: number;
  found: number;
  medianError: number;
  p95Error: number;
  /** Frames where a marker was shown with no tip near it. */
  ghosts: number;
  /** Times the left and right markers traded sticks. */
  swaps: number;
  /** Longest wait to pick a tip up again after it came back into view. */
  worstReacquireMs: number;
}

export interface HitScore {
  played: number;
  matched: number;
  missed: number;
  doubles: number;
  /** Sounds with no stroke behind them, including cancelled strokes. */
  ghosts: number;
  /** Median of sound time minus beat time. Negative is early. */
  biasMs: number;
  /** 90th percentile distance from that median. Uneven timing is felt more than a steady offset. */
  spreadMs: number;
  /** Rank correlation between stroke speed and reported speed. */
  dynamics: number;
}

export interface ScenarioScore {
  name: string;
  frames: number;
  tips: TipScore;
  sticks: HitScore;
  kick: HitScore;
}

interface Beat {
  atMs: number;
  zone: ZoneId;
  speed: number;
}

function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

function ranks(values: readonly number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(values.length);
  order.forEach(([, i], rank) => (out[i] = rank));
  return out;
}

function rankCorrelation(a: readonly number[], b: readonly number[]): number {
  if (a.length < 4) return 0;
  const ra = ranks(a);
  const rb = ranks(b);
  const mean = (a.length - 1) / 2;
  let top = 0;
  let bottom = 0;
  for (let i = 0; i < ra.length; i++) {
    top += (ra[i] - mean) * (rb[i] - mean);
    bottom += (ra[i] - mean) ** 2;
  }
  return top / bottom;
}

export function scoreHits(beats: readonly Beat[], hits: readonly PlayedHit[]): HitScore {
  const pairs = beats
    .flatMap((beat, b) => hits.map((hit, h) => ({ b, h, delta: hit.soundMs - beat.atMs, same: hit.zone === beat.zone })))
    .filter((p) => p.same && Math.abs(p.delta) <= HIT_WINDOW_MS)
    .sort((x, y) => Math.abs(x.delta) - Math.abs(y.delta));
  const beatTaken = new Set<number>();
  const hitTaken = new Set<number>();
  const matched: typeof pairs = [];
  for (const pair of pairs) {
    if (beatTaken.has(pair.b) || hitTaken.has(pair.h)) continue;
    beatTaken.add(pair.b);
    hitTaken.add(pair.h);
    matched.push(pair);
  }
  let doubles = 0;
  let ghosts = 0;
  hits.forEach((hit, h) => {
    if (hitTaken.has(h)) return;
    const echo = beats.some((beat) => beat.zone === hit.zone && Math.abs(hit.soundMs - beat.atMs) <= DOUBLE_WINDOW_MS);
    if (echo) doubles++;
    else ghosts++;
  });
  const deltas = matched.map((p) => p.delta);
  const biasMs = quantile(deltas, 0.5);
  return {
    played: beats.length,
    matched: matched.length,
    missed: beats.length - matched.length,
    doubles,
    ghosts,
    biasMs,
    spreadMs: quantile(deltas.map((d) => Math.abs(d - biasMs)), 0.9),
    dynamics: rankCorrelation(matched.map((p) => beats[p.b].speed), matched.map((p) => hits[p.h].speed)),
  };
}

interface TipSample {
  nowMs: number;
  truth: readonly (TipState & { hidden: boolean })[];
  reports: readonly TipReport[];
}

export function scoreTips(samples: readonly TipSample[], aspect: number): TipScore {
  const distance = (a: TipState, b: TipState) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
  const errors: number[] = [];
  let visible = 0;
  let found = 0;
  let ghosts = 0;
  let swaps = 0;
  let worstReacquireMs = 0;
  let swapped = false;
  const lostSince: (number | null)[] = [null, null];

  for (const { nowMs, truth, reports } of samples) {
    const shown = reports.filter((r) => r.shown);
    truth.forEach((tip, s) => {
      if (tip.hidden) {
        lostSince[s] = null;
        return;
      }
      visible++;
      const best = Math.min(Infinity, ...shown.map((r) => distance(r, tip)));
      if (best <= TIP_TOLERANCE) {
        found++;
        errors.push(best);
        const since = lostSince[s];
        if (since !== null) worstReacquireMs = Math.max(worstReacquireMs, nowMs - since);
        lostSince[s] = null;
      } else {
        lostSince[s] ??= nowMs;
      }
    });
    for (const r of shown) {
      if (truth.every((tip) => distance(r, tip) > GHOST_TIP_DISTANCE)) ghosts++;
    }
    const [a, b] = truth;
    if (reports[0].shown && reports[1].shown && distance(a, b) > 2 * TIP_TOLERANCE) {
      const straight = distance(reports[0], a) + distance(reports[1], b);
      const crossed = distance(reports[0], b) + distance(reports[1], a);
      const isSwapped = crossed < straight;
      if (isSwapped !== swapped) swaps++;
      swapped = isSwapped;
    }
  }
  const last = samples[samples.length - 1]?.nowMs ?? 0;
  for (const since of lostSince) if (since !== null) worstReacquireMs = Math.max(worstReacquireMs, last - since);

  return { visible, found, medianError: quantile(errors, 0.5), p95Error: quantile(errors, 0.95), ghosts, swaps, worstReacquireMs };
}

/** Taps the tape like a player would: close, but a little off centre. */
function calibrateOn(pipeline: Pipeline, scene: Scene, from: Scenario['calibrate']): void {
  const still: Scene = from === 'bright' ? { ...scene, camera: bright(60) } : scene;
  const renderer = new SceneRenderer(still, SCAN.width, SCAN.height);
  const midMs = 300;
  const rgba = renderer.render({ index: 0, midMs, nowMs: midMs });
  const tip = tipAt(scene.sticks[1], midMs);
  pipeline.calibrate(rgba, tip.x + 0.005, tip.y + 0.006);
}

export function runScenario(scenario: Scenario, createPipeline: () => Pipeline): ScenarioScore {
  const { scene } = scenario;
  const pipeline = createPipeline();
  calibrateOn(pipeline, scene, scenario.calibrate);
  const renderer = new SceneRenderer(scene, SCAN.width, SCAN.height);
  const samples: TipSample[] = [];
  const hits: PlayedHit[] = [];
  for (const frame of listFrames(scene)) {
    const result = pipeline.frame(renderer.render(frame), frame.nowMs);
    hits.push(...result.hits);
    samples.push({
      nowMs: frame.nowMs,
      truth: scene.sticks.map((path) => ({ ...tipAt(path, frame.midMs), hidden: isHidden(path, frame.midMs) })),
      reports: result.tips.map((t) => ({ ...t })),
    });
  }
  const beats = scene.sticks.flatMap((path) =>
    path.strokes.flatMap((k) => (k.zone ? [{ atMs: k.atMs, zone: k.zone, speed: strokeSpeed(k) }] : [])),
  );
  const kickBeats = scene.kicks.filter((k) => !k.silent).map((k) => ({ atMs: k.atMs, zone: 'kick' as const, speed: k.lift / k.downMs }));
  return {
    name: scenario.name,
    frames: samples.length,
    tips: scoreTips(samples, scene.aspect),
    sticks: scoreHits(beats, hits.filter((h) => h.zone !== 'kick')),
    kick: scoreHits(kickBeats, hits.filter((h) => h.zone === 'kick')),
  };
}
