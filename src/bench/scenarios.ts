import { DEFAULT_ZONES, type ZoneId } from '../core';
import type { KickStroke, StickPath, Stroke, StrokeStyle } from './motion';
import { createRandom } from './random';
import type { CameraModel, Distractor, Scene } from './render';

export interface Scenario {
  name: string;
  scene: Scene;
  /** Where the player sampled the tape: in this light, or earlier in a bright room. */
  calibrate: 'here' | 'bright';
}

const START_MS = 1100;

const GREEN = '#39ff4a';
const ORANGE = '#ff5a1f';
const PINK = '#ff3d9a';
const BLUE = '#2f6bff';

export function bright(fps: number): CameraModel {
  return {
    fps,
    exposureMs: Math.min(7, 500 / fps),
    light: 1,
    autoGain: 0,
    tint: [1, 1, 1],
    noise: 1.5,
    chroma: 1,
    dropRate: 0,
    burstRate: 0,
    jitterMs: 0.5,
  };
}

function indoor(fps: number): CameraModel {
  return { ...bright(fps), exposureMs: 750 / fps, light: 0.45, autoGain: 0.3, tint: [1.06, 1, 0.86], noise: 4, chroma: 0.92 };
}

function dim(fps: number): CameraModel {
  return { ...bright(fps), exposureMs: 950 / fps, light: 0.1, autoGain: 0.2, tint: [1.15, 1, 0.7], noise: 8, chroma: 0.75 };
}

function veryDim(fps: number): CameraModel {
  return { ...dim(fps), light: 0.04, autoGain: 0.12, noise: 12, chroma: 0.6 };
}

interface Beat {
  atMs: number;
  zone: ZoneId | null;
  height?: number;
  downMs?: number;
}

interface PartOptions {
  height?: number;
  downMs?: number;
  style?: StrokeStyle;
  looseMs?: number;
  rest: { x: number; y: number };
  hiddenMs?: StickPath['hiddenMs'];
}

/** Turns a list of beats into one stick's path, with human scatter in time and place. */
function part(random: () => number, beats: readonly Beat[], options: PartOptions): StickPath {
  const spread = (size: number) => (random() * 2 - 1) * size;
  const strokes = beats.map((beat): Stroke => {
    const target = DEFAULT_ZONES[beat.zone ?? (options.rest.x < 0.45 ? 'hihat' : 'snare')];
    const y = beat.zone
      ? target.y + target.height * (0.5 + spread(0.12))
      : target.y - 0.045 - random() * 0.03;
    return {
      atMs: beat.atMs + spread(options.looseMs ?? 6),
      zone: beat.zone,
      x: target.x + target.width * (0.5 + spread(0.18)),
      y,
      height: (beat.height ?? options.height ?? 0.2) * (1 + spread(0.12)),
      downMs: beat.downMs ?? options.downMs ?? 130,
      style: beat.zone ? options.style ?? 'pad' : 'air',
    };
  });
  return { strokes, rest: options.rest, hiddenMs: options.hiddenMs };
}

function every(stepMs: number, count: number, zone: ZoneId | null, offsetMs = 0): Beat[] {
  return Array.from({ length: count }, (_, i) => ({ atMs: START_MS + offsetMs + i * stepMs, zone }));
}

const LEFT_REST = { x: 0.24, y: 0.34 };
const RIGHT_REST = { x: 0.6, y: 0.4 };

interface SceneInit {
  left?: StickPath;
  right?: StickPath;
  kicks?: KickStroke[];
  camera: CameraModel;
  tape?: string;
  tapeCm?: number;
  shirt?: string;
  distractors?: Distractor[];
  aspect?: number;
}

function scene(seed: number, init: SceneInit): Scene {
  const sticks: [StickPath, StickPath] = [
    init.left ?? { strokes: [], rest: LEFT_REST },
    init.right ?? { strokes: [], rest: RIGHT_REST },
  ];
  const last = Math.max(
    0,
    ...sticks.flatMap((s) => s.strokes.map((k) => k.atMs)),
    ...(init.kicks ?? []).map((k) => k.atMs),
  );
  return {
    durationMs: last + 700,
    sticks,
    kicks: init.kicks ?? [],
    tape: init.tape ?? GREEN,
    tapeCm: init.tapeCm ?? 3,
    shirt: init.shirt ?? '#4a4f5c',
    distractors: init.distractors ?? [],
    camera: init.camera,
    aspect: init.aspect ?? 0.56,
    seed,
  };
}

function kicks(random: () => number, stepMs: number, count: number, offsetMs = 0): KickStroke[] {
  return Array.from({ length: count }, (_, i) => ({
    atMs: START_MS + offsetMs + i * stepMs + (random() - 0.5) * 12,
    lift: 0.035 + random() * 0.015,
    downMs: 80 + random() * 30,
  }));
}

/** Small taps with the heel down, the way most people play while sitting. */
function lightKicks(random: () => number, stepMs: number, count: number): KickStroke[] {
  return kicks(random, stepMs, count).map((k) => ({ ...k, lift: 0.014 + random() * 0.006 }));
}

/** Pairs of quick kicks. */
function doubleKicks(random: () => number, stepMs: number, gapMs: number, count: number): KickStroke[] {
  return Array.from({ length: count * 2 }, (_, i) => ({
    atMs: START_MS + Math.floor(i / 2) * stepMs + (i % 2) * gapMs,
    lift: 0.024 + random() * 0.008,
    downMs: gapMs * 0.45,
    upMs: i % 2 ? gapMs * 0.5 : 120,
  }));
}

/** A leg that lifts and settles slowly, with a real kick now and then. */
function restlessLeg(random: () => number, count: number): KickStroke[] {
  return Array.from({ length: count }, (_, i) =>
    i % 3 === 2
      ? { atMs: START_MS + i * 900, lift: 0.04, downMs: 90 }
      : { atMs: START_MS + i * 900, lift: 0.025 + random() * 0.02, downMs: 420 + random() * 150, upMs: 300, silent: true },
  );
}

interface Feel {
  seed: number;
  tempo: number;
  tape?: string;
  shirt?: string;
  style?: StrokeStyle;
}

/** Hi-hat eighths on the left stick, snare backbeat on the right. */
function groove(name: string, camera: CameraModel, feel: Feel, extra: Partial<SceneInit> = {}, calibrate: Scenario['calibrate'] = 'here'): Scenario {
  const random = createRandom(feel.seed);
  const eighth = 30000 / feel.tempo;
  return {
    name,
    calibrate,
    scene: scene(feel.seed, {
      camera,
      tape: feel.tape,
      shirt: feel.shirt,
      left: part(random, every(eighth, 16, 'hihat'), { rest: LEFT_REST, style: feel.style, height: 0.16, downMs: 110 }),
      right: part(random, every(eighth * 4, 4, 'snare', eighth * 2), { rest: RIGHT_REST, style: feel.style, height: 0.24, downMs: 130 }),
      ...extra,
    }),
  };
}

/** Alternating strokes on the snare. `strokesPerSecond` counts both hands. */
function singles(name: string, camera: CameraModel, feel: Feel, strokesPerSecond: number, extra: Partial<SceneInit> = {}, calibrate: Scenario['calibrate'] = 'here'): Scenario {
  const random = createRandom(feel.seed);
  const step = 1000 / strokesPerSecond;
  // About 7 m/s at the tip, a firm rock stroke.
  const options = { style: feel.style, height: 0.18, downMs: 68, looseMs: Math.min(6, step * 0.06) };
  return {
    name,
    calibrate,
    scene: scene(feel.seed, {
      camera,
      tape: feel.tape,
      shirt: feel.shirt,
      left: part(random, every(step * 2, 14, 'hihat'), { rest: LEFT_REST, ...options }),
      right: part(random, every(step * 2, 14, 'snare', step), { rest: RIGHT_REST, ...options }),
      ...extra,
    }),
  };
}

/** Both sticks on one drum, alternating or as double strokes (right right left left). */
function roll(name: string, camera: CameraModel, feel: Feel, strokesPerSecond: number, sticking: 'single' | 'double'): Scenario {
  const random = createRandom(feel.seed);
  const step = 1000 / strokesPerSecond;
  const left: Beat[] = [];
  const right: Beat[] = [];
  for (let i = 0; i < 28; i++) {
    const hand = sticking === 'single' ? i % 2 : Math.floor(i / 2) % 2;
    const second = sticking === 'double' && i % 2 === 1;
    (hand === 0 ? right : left).push({ atMs: START_MS + i * step, zone: 'snare', height: second ? 0.05 : 0.09, downMs: second ? step * 0.5 : step * 0.8 });
  }
  const options = { style: feel.style, looseMs: step * 0.05 };
  const result = scene(feel.seed, {
    camera,
    tape: feel.tape,
    left: part(random, left, { rest: { x: 0.46, y: 0.4 }, ...options }),
    right: part(random, right, { rest: { x: 0.64, y: 0.4 }, ...options }),
  });
  // Two sticks on one drum land side by side.
  for (const [s, path] of result.sticks.entries()) for (const k of path.strokes) k.x = 0.5 + s * 0.12 + (k.x - 0.56) * 0.3;
  return { name, calibrate: 'here', scene: result };
}

/** Each hand swaps between hi-hat and snare on every beat, so the sticks keep crossing. */
function crossing(name: string, camera: CameraModel, feel: Feel, tempo: number): Scenario {
  const random = createRandom(feel.seed);
  const step = 60000 / tempo;
  const swap = (first: ZoneId, second: ZoneId): Beat[] =>
    Array.from({ length: 14 }, (_, i) => ({ atMs: START_MS + i * step, zone: i % 2 === 0 ? first : second }));
  return {
    name,
    calibrate: 'here',
    scene: scene(feel.seed, {
      camera,
      tape: feel.tape,
      left: part(random, swap('hihat', 'snare'), { rest: LEFT_REST, style: feel.style, height: 0.18, downMs: 120 }),
      right: part(random, swap('snare', 'hihat'), { rest: RIGHT_REST, style: feel.style, height: 0.22, downMs: 120 }),
    }),
  };
}

/** Real strokes mixed with strokes pulled back just above the drum. */
function cancelled(name: string, camera: CameraModel, feel: Feel, downMs = 120): Scenario {
  const random = createRandom(feel.seed);
  const mix = (zone: ZoneId, offset: number): Beat[] =>
    Array.from({ length: 16 }, (_, i) => ({ atMs: START_MS + offset + i * 420, zone: i % 3 === 1 ? zone : null, height: 0.2, downMs }));
  return {
    name,
    calibrate: 'here',
    scene: scene(feel.seed, {
      camera,
      tape: feel.tape,
      left: part(random, mix('hihat', 0), { rest: LEFT_REST, style: feel.style }),
      right: part(random, mix('snare', 210), { rest: RIGHT_REST, style: feel.style }),
    }),
  };
}

function flams(name: string, camera: CameraModel, feel: Feel): Scenario {
  const random = createRandom(feel.seed);
  const beats = Array.from({ length: 12 }, (_, i) => i);
  const result = scene(feel.seed, {
    camera,
    tape: feel.tape,
    // Even beats land together on two drums. Odd beats are flams 30 ms apart on the snare.
    left: part(random, beats.map((i) => ({ atMs: START_MS + i * 460 - (i % 2) * 30, zone: i % 2 ? 'snare' : 'hihat' })), { rest: LEFT_REST, height: 0.16, downMs: 120, looseMs: 3, style: feel.style }),
    right: part(random, beats.map((i) => ({ atMs: START_MS + i * 460, zone: 'snare' })), { rest: RIGHT_REST, height: 0.2, downMs: 120, looseMs: 3, style: feel.style }),
  });
  for (const k of result.sticks[0].strokes) if (k.zone === 'snare') k.x = 0.46;
  for (const k of result.sticks[1].strokes) k.x = 0.63;
  return { name, calibrate: 'here', scene: result };
}

/** Accents and quiet ghost notes from the same hand. */
function dynamics(name: string, camera: CameraModel, feel: Feel): Scenario {
  const random = createRandom(feel.seed);
  const line = (zone: ZoneId, offset: number): Beat[] =>
    Array.from({ length: 16 }, (_, i) => {
      const level = [1, 0.25, 0.5, 0.3][i % 4];
      return { atMs: START_MS + offset + i * 330, zone, height: 0.05 + 0.19 * level, downMs: 125 - 35 * level };
    });
  return {
    name,
    calibrate: 'here',
    scene: scene(feel.seed, {
      camera,
      tape: feel.tape,
      left: part(random, line('hihat', 0), { rest: LEFT_REST, style: feel.style }),
      right: part(random, line('snare', 165), { rest: RIGHT_REST, style: feel.style }),
    }),
  };
}

const POSTER: Distractor[] = [{ color: '#3fe85a', x: 0.78, y: 0.2, width: 0.12, height: 0.07 }];
const MOVING: Distractor[] = [{ color: '#4bf06a', x: 0.44, y: 0.93, width: 0.08, height: 0.05, sway: 0.03 }];

function occlusions(from: number, stepMs: number, count: number, lengthMs: number): [number, number][] {
  return Array.from({ length: count }, (_, i) => [START_MS + from + i * stepMs, START_MS + from + i * stepMs + lengthMs]);
}

function withOcclusion(base: Scenario, left: [number, number][], right: [number, number][]): Scenario {
  const [a, b] = base.scene.sticks;
  return { ...base, scene: { ...base.scene, sticks: [{ ...a, hiddenMs: left }, { ...b, hiddenMs: right }] } };
}

/** Scenarios used while choosing tracker settings. */
export function tuningScenarios(): Scenario[] {
  const kickRandom = createRandom(77);
  return [
    groove('slow 60 fps', indoor(60), { seed: 1, tempo: 70 }),
    groove('groove 30 fps', indoor(30), { seed: 2, tempo: 110 }),
    groove('groove 60 fps', indoor(60), { seed: 3, tempo: 110 }),
    groove('groove 120 fps', bright(120), { seed: 4, tempo: 110 }),
    groove('groove air 60 fps', indoor(60), { seed: 5, tempo: 110, style: 'air' }),
    singles('fast 30 fps', indoor(30), { seed: 6, tempo: 0 }, 9),
    singles('fast 60 fps', indoor(60), { seed: 7, tempo: 0 }, 9),
    singles('fast 120 fps', bright(120), { seed: 8, tempo: 0 }, 9),
    singles('fast air 60 fps', indoor(60), { seed: 9, tempo: 0, style: 'air' }, 8),
    groove('dim slow 30 fps', dim(30), { seed: 10, tempo: 80 }),
    singles('dim fast 30 fps', dim(30), { seed: 11, tempo: 0 }, 8),
    groove('dim, colour from bright room', dim(30), { seed: 12, tempo: 90 }, {}, 'bright'),
    groove('very dim 24 fps', veryDim(24), { seed: 13, tempo: 80 }),
    groove('dropped frames 60 fps', { ...indoor(60), dropRate: 0.12, burstRate: 0.02, jitterMs: 6 }, { seed: 14, tempo: 110 }),
    crossing('crossing 60 fps', indoor(60), { seed: 15, tempo: 0 }, 130),
    withOcclusion(groove('occlusion 60 fps', indoor(60), { seed: 16, tempo: 90 }), occlusions(300, 1300, 4, 130), occlusions(800, 1500, 3, 220)),
    groove('same-colour poster', indoor(60), { seed: 17, tempo: 110 }, { distractors: POSTER }),
    groove('same-colour moving object', indoor(60), { seed: 18, tempo: 110 }, { distractors: MOVING }),
    groove('orange tape near skin', indoor(60), { seed: 19, tempo: 110, tape: ORANGE }),
    groove('orange tape near skin, dim 30 fps', dim(30), { seed: 35, tempo: 100, tape: ORANGE }),
    singles('orange tape near skin, dim 60 fps', dim(60), { seed: 36, tempo: 0, tape: ORANGE }, 6),
    cancelled('cancelled strokes 60 fps', indoor(60), { seed: 20, tempo: 0 }),
    cancelled('cancelled strokes 30 fps', indoor(30), { seed: 21, tempo: 0 }),
    cancelled('fast cancelled strokes 30 fps', indoor(30), { seed: 33, tempo: 0 }, 85),
    cancelled('dim cancelled strokes 30 fps', dim(30), { seed: 34, tempo: 0 }, 100),
    flams('flams and unisons 60 fps', indoor(60), { seed: 22, tempo: 0 }),
    roll('single roll 60 fps', indoor(60), { seed: 23, tempo: 0 }, 12, 'single'),
    roll('double roll 60 fps', indoor(60), { seed: 24, tempo: 0 }, 11, 'double'),
    roll('double roll 120 fps', bright(120), { seed: 25, tempo: 0 }, 13, 'double'),
    dynamics('dynamics 60 fps', indoor(60), { seed: 26, tempo: 0 }),
    groove('small tape dim 30 fps', dim(30), { seed: 29, tempo: 90 }, { tapeCm: 2 }),
    singles('green tape over red shirt', indoor(60), { seed: 30, tempo: 0, shirt: '#a8323a' }, 7),
    singles('blue tape over yellow shirt', indoor(60), { seed: 32, tempo: 0, tape: BLUE, shirt: '#c9a227' }, 7),
    singles('pink tape over blue shirt', indoor(30), { seed: 31, tempo: 0, tape: PINK, shirt: '#2d4fa0' }, 6),
    groove('kick groove 60 fps', indoor(60), { seed: 27, tempo: 100 }, { kicks: kicks(kickRandom, 600, 8) }),
    groove('kick groove dim 30 fps', dim(30), { seed: 28, tempo: 90 }, { kicks: kicks(kickRandom, 667, 7) }),
    groove('light kicks 30 fps', indoor(30), { seed: 40, tempo: 100 }, { kicks: lightKicks(kickRandom, 600, 8) }),
    groove('light kicks 60 fps', indoor(60), { seed: 41, tempo: 100 }, { kicks: lightKicks(kickRandom, 600, 8) }),
    groove('light kicks 120 fps', bright(120), { seed: 42, tempo: 100 }, { kicks: lightKicks(kickRandom, 600, 8) }),
    groove('light kicks dim 30 fps', dim(30), { seed: 43, tempo: 100 }, { kicks: lightKicks(kickRandom, 600, 8) }),
    groove('double kicks 60 fps', indoor(60), { seed: 44, tempo: 100 }, { kicks: doubleKicks(kickRandom, 800, 140, 6) }),
    groove('double kicks 30 fps', indoor(30), { seed: 45, tempo: 100 }, { kicks: doubleKicks(kickRandom, 800, 160, 6) }),
    groove('restless leg 30 fps', indoor(30), { seed: 46, tempo: 100 }, { kicks: restlessLeg(kickRandom, 7) }),
    groove('restless leg 60 fps', indoor(60), { seed: 47, tempo: 100 }, { kicks: restlessLeg(kickRandom, 7) }),
    groove('restless leg 120 fps', bright(120), { seed: 48, tempo: 100 }, { kicks: restlessLeg(kickRandom, 7) }),
    groove('restless leg dim 60 fps', dim(60), { seed: 49, tempo: 100 }, { kicks: restlessLeg(kickRandom, 7) }),
    groove('restless leg dim 24 fps', dim(24), { seed: 50, tempo: 80 }, { kicks: restlessLeg(kickRandom, 7) }),
  ];
}

/**
 * Different seeds, colours, tempos, framing and combinations. Look at these after a change is
 * settled, never while choosing its numbers.
 */
export function heldOutScenarios(): Scenario[] {
  const kickRandom = createRandom(991);
  return [
    groove('groove 24 fps', indoor(24), { seed: 101, tempo: 96, tape: PINK }),
    groove('groove 60 fps, short tape', indoor(60), { seed: 102, tempo: 124, tape: GREEN, shirt: '#8c3b3b' }, { tapeCm: 2 }),
    groove('groove air 120 fps', indoor(120), { seed: 103, tempo: 118, tape: BLUE, style: 'air' }),
    singles('fast air 30 fps', indoor(30), { seed: 104, tempo: 0, tape: PINK, style: 'air' }, 7),
    singles('fast 60 fps, dropped frames', { ...indoor(60), dropRate: 0.1, burstRate: 0.015, jitterMs: 5 }, { seed: 105, tempo: 0, tape: GREEN }, 10),
    singles('dim fast 60 fps', dim(60), { seed: 106, tempo: 0, tape: PINK }, 8),
    groove('dim, colour from bright room, pink', dim(30), { seed: 107, tempo: 104, tape: PINK }, {}, 'bright'),
    crossing('crossing dim 30 fps', dim(30), { seed: 108, tempo: 0, tape: GREEN }, 110),
    crossing('crossing air 60 fps', indoor(60), { seed: 109, tempo: 0, tape: PINK, style: 'air' }, 150),
    withOcclusion(singles('fast with occlusion', indoor(60), { seed: 110, tempo: 0, tape: GREEN }, 6), occlusions(250, 1100, 4, 100), occlusions(700, 1200, 3, 180)),
    groove('two same-colour objects', indoor(30), { seed: 111, tempo: 100 }, { distractors: [...POSTER, { color: '#46ff66', x: 0.04, y: 0.72, width: 0.07, height: 0.05 }] }),
    groove('orange tape, dim', dim(30), { seed: 112, tempo: 90, tape: ORANGE }),
    cancelled('cancelled strokes, dropped frames', { ...indoor(60), dropRate: 0.1, burstRate: 0.02, jitterMs: 5 }, { seed: 113, tempo: 0, tape: PINK }),
    cancelled('cancelled strokes 120 fps', bright(120), { seed: 114, tempo: 0 }),
    roll('single roll 30 fps', indoor(30), { seed: 115, tempo: 0 }, 10, 'single'),
    roll('double roll 60 fps, pink', indoor(60), { seed: 116, tempo: 0, tape: PINK }, 12, 'double'),
    flams('flams and unisons 30 fps', indoor(30), { seed: 117, tempo: 0, tape: PINK }),
    dynamics('dynamics air 60 fps', indoor(60), { seed: 118, tempo: 0, tape: PINK, style: 'air' }),
    groove('wide stage 60 fps', indoor(60), { seed: 119, tempo: 110 }, { aspect: 0.95 }),
    groove('kick groove 120 fps', bright(120), { seed: 120, tempo: 116 }, { kicks: kicks(kickRandom, 517, 9) }),
    groove('kick groove 30 fps', indoor(30), { seed: 121, tempo: 100, tape: PINK }, { kicks: kicks(kickRandom, 600, 8, 300) }),
    groove('light kicks 60 fps, dropped frames', { ...indoor(60), dropRate: 0.1, burstRate: 0.015, jitterMs: 5 }, { seed: 130, tempo: 92 }, { kicks: lightKicks(kickRandom, 652, 8) }),
    groove('light kicks dim 60 fps', dim(60), { seed: 131, tempo: 104, tape: PINK }, { kicks: lightKicks(kickRandom, 577, 8) }),
    groove('double kicks 120 fps', bright(120), { seed: 132, tempo: 96 }, { kicks: doubleKicks(kickRandom, 760, 130, 6) }),
    groove('restless leg dim 30 fps', dim(30), { seed: 133, tempo: 88 }, { kicks: restlessLeg(kickRandom, 7) }),
  ];
}
