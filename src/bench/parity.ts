import {
  BlobTracker,
  DEFAULT_ZONES,
  HitDetector,
  KickMotionDetector,
  MarkerTrackManager,
  sampleColorRangeFromPatch,
  type BlobDetectionResult,
  type CalibrationConfig,
  type ColorRange,
  type DetectedBlob,
  type KickConfig,
} from '../core';
import { createPipeline, SCAN } from './pipeline';
import { listFrames, SceneRenderer } from './render';
import type { Scenario } from './scenarios';
import { tipAt } from './motion';

/**
 * Inputs and results that the native port must reproduce. Frames are drawn from a short list of
 * rectangles with integer arithmetic, so both languages feed identical pixels to the detector.
 */
export interface ParityFixture {
  clips: Clip[];
  plays: Play[];
  legs: Leg[];
}

/** `[x, y, width, height, r, g, b, percent]` in scan pixels, mixed over what is already there. */
type Box = [number, number, number, number, number, number, number, number];

interface Clip {
  name: string;
  noise: number;
  room: [number, number, number];
  /** Taps that pick the stick and foot colours on the first frame, in stage coordinates. */
  taps: { stick: [number, number]; foot: [number, number] | null };
  calibration: { stick: ColorRange; foot: ColorRange | null };
  frames: { nowMs: number; boxes: Box[]; expected: FrameResult }[];
}

/** `[x, y, mass, peak, area]` */
type Blob = [number, number, number, number, number];
/** `[visible, predicted, x, y, vx, vy]` */
type Marker = [boolean, boolean, number, number, number, number];
/** `[zone, tracker, soundMs, speed]` */
type Hit = [string, string, number, number];

interface FrameResult {
  sticks: Blob[];
  foot: Blob | null;
  markers: Marker[];
  hits: Hit[];
}

/** Detected blobs of a scored scenario, to compare tracking and hits without the pixels. */
interface Play {
  name: string;
  frames: { nowMs: number; sticks: Blob[]; markers: Marker[]; hits: Hit[] }[];
}

/** A bare leg in the kick zone. `expected` is `[level, signedFlow, energy, armed, hit]`. */
interface Leg {
  name: string;
  noise: number;
  room: [number, number, number];
  kick: KickConfig;
  frames: { nowMs: number; boxes: Box[]; expected: [number, number, number, boolean, boolean] }[];
}

const { width, height } = SCAN;

export function paint(clip: Pick<Clip, 'noise' | 'room'>, index: number, boxes: readonly Box[]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < rgba.length; p += 4) rgba.set([...clip.room, 255], p);
  for (const [x0, y0, w, h, r, g, b, percent] of boxes) {
    for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) {
        const p = (y * width + x) * 4;
        [r, g, b].forEach((c, i) => {
          rgba[p + i] = Math.floor((rgba[p + i] * (100 - percent) + c * percent) / 100);
        });
      }
    }
  }
  // A linear congruential generator, seeded per frame.
  let state = (index + 1) * 7919;
  const span = 2 * clip.noise + 1;
  for (let p = 0; p < rgba.length; p++) {
    if (p % 4 === 3) continue;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    rgba[p] = Math.min(255, Math.max(0, rgba[p] + ((state >>> 24) % span) - clip.noise));
  }
  return rgba;
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;
const packBlob = (b: DetectedBlob): Blob => [round(b.x), round(b.y), round(b.mass), round(b.peak), b.area];

function unpackBlob([x, y, mass, peak, area]: Blob): DetectedBlob {
  return { x, y, mass, peak, area, minX: x, minY: y, maxX: x, maxY: y };
}

/** Tracks and plays detections. The blobs are rounded first, as the other side will read them. */
function createFollower(): (detection: BlobDetectionResult, nowMs: number) => Pick<FrameResult, 'markers' | 'hits'> {
  const tracks = new MarkerTrackManager();
  const detector = new HitDetector();
  return (detection, nowMs) => {
    const markers = tracks.update(detection, nowMs);
    const hits = detector.process(markers, DEFAULT_ZONES, nowMs);
    return {
      markers: [markers['stick-0'], markers['stick-1'], markers.foot].map((m) => [m.visible, m.predicted, round(m.x), round(m.y), round(m.vx), round(m.vy)]),
      hits: hits.map((h) => [h.zone, h.tracker, round(h.soundMs), round(h.vy)]),
    };
  };
}

export function runClip(clip: Omit<Clip, 'calibration' | 'frames'> & { frames: { nowMs: number; boxes: Box[] }[] }): Clip {
  const first = paint(clip, 0, clip.frames[0].boxes);
  const sample = ([x, y]: [number, number]) => sampleColorRangeFromPatch(first, width, height, x, y);
  const calibration: CalibrationConfig & { stick: ColorRange } = {
    stick: sample(clip.taps.stick),
    foot: clip.taps.foot && sample(clip.taps.foot),
  };
  const blobs = new BlobTracker();
  const follow = createFollower();
  return {
    ...clip,
    calibration,
    frames: clip.frames.map(({ nowMs, boxes }, i) => {
      const found = blobs.detect(paint(clip, i, boxes), width, height, calibration);
      const sticks = found.sticks.map(packBlob);
      const foot = found.foot && packBlob(found.foot);
      const rounded = { sticks: sticks.map(unpackBlob), foot: foot && unpackBlob(foot), durationMs: 0 };
      return { nowMs, boxes, expected: { sticks, foot, ...follow(rounded, nowMs) } };
    }),
  };
}

export function runPlay(play: { name: string; frames: { nowMs: number; sticks: Blob[] }[] }): Play {
  const follow = createFollower();
  return {
    name: play.name,
    frames: play.frames.map(({ nowMs, sticks }) => ({
      nowMs,
      sticks,
      ...follow({ sticks: sticks.map(unpackBlob), foot: null, durationMs: 0 }, nowMs),
    })),
  };
}

export function runLeg(leg: Omit<Leg, 'frames'> & { frames: { nowMs: number; boxes: Box[] }[] }): Leg {
  const detector = new KickMotionDetector();
  return {
    ...leg,
    frames: leg.frames.map(({ nowMs, boxes }, i) => {
      const { level, signedFlow, energy, armed, hit } = detector.process(
        paint(leg, i, boxes), width, height, DEFAULT_ZONES.kick, leg.kick, nowMs,
      );
      return { nowMs, boxes, expected: [round(level), round(signedFlow), round(energy), armed, hit !== null] };
    }),
  };
}

/** A tip that falls from `top` to `low` every `period` frames, drawn as a streak while it moves. */
function tipBox(frame: number, x: number, top: number, low: number, period: number, shift: number, color: [number, number, number]): Box {
  const at = (f: number) => {
    const phase = (((f + shift) % period) + period) % period;
    const down = Math.floor(period / 3);
    return phase < period - down
      ? Math.round(low - ((low - top) * Math.min(phase, down)) / down)
      : Math.round(top + ((low - top) * (phase - period + down) ** 2) / down ** 2);
  };
  const from = Math.min(at(frame), at(frame + 1));
  const travel = Math.abs(at(frame + 1) - at(frame));
  return [x, from, 5, 4 + travel, ...color, Math.max(20, Math.round(400 / (4 + travel)))];
}

function clips(): Clip[] {
  const frames = (count: number, stepMs: number, boxes: (i: number) => Box[]) =>
    Array.from({ length: count }, (_, i) => ({ nowMs: 1000 + Math.round(i * stepMs * 100) / 100, boxes: boxes(i) }));
  const green: [number, number, number] = [40, 220, 70];
  const orange: [number, number, number] = [150, 62, 34];
  const pink: [number, number, number] = [235, 45, 170];
  return [
    runClip({
      name: 'green tape and a pink foot marker',
      noise: 4,
      room: [118, 114, 106],
      taps: { stick: [0.225, 0.515], foot: [0.69, 0.575] },
      frames: frames(75, 1000 / 60, (i) => [
        tipBox(i, 34, 46, 60, 25, 0, green),
        tipBox(i, 92, 52, 68, 30, 9, green),
        [106, [66, 62, 60, 62, 68, 76, 84][Math.min(6, i % 30)], 8, 6, ...pink, 100],
      ]),
    }),
    runClip({
      name: 'green tape over a red shirt',
      noise: 3,
      room: [120, 116, 108],
      taps: { stick: [0.225, 0.53], foot: null },
      frames: frames(50, 1000 / 30, (i) => [
        [20, 30, 110, 80, 160, 44, 52, 100],
        tipBox(i, 34, 44, 62, 12, 0, green),
        tipBox(i, 92, 50, 70, 14, 5, green),
      ]),
    }),
    runClip({
      name: 'dim orange tape with hands and a face',
      noise: 7,
      room: [58, 56, 52],
      taps: { stick: [0.225, 0.53], foot: null },
      frames: frames(80, 1000 / 30, (i) => [
        [66, 4, 26, 24, 100, 66, 50, 100],
        [16 + (i % 6 < 3 ? 1 : 0), 74, 14, 16, 100, 66, 50, 100],
        [104, 78 + (i % 8 < 4 ? 1 : 0), 14, 16, 100, 66, 50, 100],
        tipBox(i, 34, 46, 62, 16, 0, orange),
        tipBox(i, 92, 52, 70, 20, 7, orange),
      ]),
    }),
  ];
}

/** A light knee over a dark floor. Its top edge follows `[time, row]` points and is three rows soft. */
function legFrames(fps: number, path: readonly [number, number][]): { nowMs: number; boxes: Box[] }[] {
  const frames: { nowMs: number; boxes: Box[] }[] = [];
  for (let i = 0; (i * 1000) / fps < path[path.length - 1][0]; i++) {
    const ms = (i * 1000) / fps;
    const next = path.findIndex(([at]) => at > ms);
    const [[fromMs, from], [toMs, to]] = [path[next - 1], path[next]];
    const edge = from + ((to - from) * (ms - fromMs)) / (toMs - fromMs);
    const row = Math.floor(edge);
    const soft = (k: number) => Math.round((100 * (k + 1 - (edge - row))) / 3);
    const at = (y: number, h: number, percent: number): Box => [50, y, 62, h, 158, 132, 112, percent];
    frames.push({
      nowMs: 1000 + round(ms),
      boxes: [at(row, 1, soft(0)), at(row + 1, 1, soft(1)), at(row + 2, 1, soft(2)), at(row + 3, height - row - 3, 100)],
    });
  }
  return frames;
}

function legs(): Leg[] {
  // A light tap, a leg being lowered, a stomp and a quick pair.
  const path: [number, number][] = [
    [0, 86], [150, 86], [270, 84], [310, 86], [450, 86], [570, 82], [870, 86],
    [950, 86], [1070, 81], [1140, 86], [1210, 82], [1270, 86], [1400, 86],
  ];
  const room: [number, number, number] = [44, 42, 40];
  return [
    runLeg({ name: 'stomp 60 fps', noise: 4, room, kick: { mode: 'stomp', sensitivity: 5 }, frames: legFrames(60, path) }),
    runLeg({ name: 'stomp 30 fps, sensitive', noise: 9, room, kick: { mode: 'stomp', sensitivity: 8 }, frames: legFrames(30, path) }),
    runLeg({ name: 'shake 120 fps', noise: 3, room, kick: { mode: 'shake', sensitivity: 9 }, frames: legFrames(120, path) }),
  ];
}

function play(scenario: Scenario): Play {
  const { scene } = scenario;
  const renderer = new SceneRenderer(scene, width, height);
  const seen: { nowMs: number; sticks: Blob[] }[] = [];
  const pipeline = createPipeline((found, nowMs) => seen.push({ nowMs: round(nowMs), sticks: found.sticks.map(packBlob) }));
  const tip = tipAt(scene.sticks[1], 300);
  pipeline.calibrate(renderer.render({ index: 0, midMs: 300, nowMs: 300 }), tip.x, tip.y);
  for (const frame of listFrames(scene)) if (frame.nowMs < 4500) pipeline.frame(renderer.render(frame), frame.nowMs);
  return runPlay({ name: scenario.name, frames: seen });
}

export function buildParityFixture(scenarios: readonly Scenario[]): ParityFixture {
  const names = ['crossing 60 fps', 'same-colour poster', 'occlusion 60 fps', 'double roll 60 fps', 'dim cancelled strokes 30 fps'];
  return { clips: clips(), plays: scenarios.filter((s) => names.includes(s.name)).map(play), legs: legs() };
}
