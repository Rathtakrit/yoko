import type { ZoneId } from '../core';

/**
 * `pad` strokes stop dead on a surface and rebound. `air` strokes slow down and turn around in
 * empty space. In both, `atMs` is the lowest point, which the scorer treats as the intended beat.
 */
export type StrokeStyle = 'pad' | 'air';

export interface Stroke {
  atMs: number;
  /** Drum the player means to hit. `null` is a stroke pulled back before it lands. */
  zone: ZoneId | null;
  x: number;
  y: number;
  /** Drop from the top of the stroke to `y`, in stage heights. */
  height: number;
  downMs: number;
  style: StrokeStyle;
}

export interface TipState {
  x: number;
  y: number;
}

export interface StickPath {
  strokes: readonly Stroke[];
  rest: TipState;
  /** Intervals where a hand or arm covers the tip. */
  hiddenMs?: readonly (readonly [number, number])[];
}

const AIR_STEPS = 128;

/** Share of an air stroke's drop covered by time `u`: speed rises, peaks past halfway, ends at zero. */
const AIR_PROFILE = (() => {
  const table = new Float64Array(AIR_STEPS + 1);
  for (let i = 1; i <= AIR_STEPS; i++) {
    const u = (i - 0.5) / AIR_STEPS;
    table[i] = table[i - 1] + u ** 1.6 * (1 - u) ** 0.6;
  }
  const total = table[AIR_STEPS];
  return table.map((v) => v / total);
})();

/** Peak speed of an air stroke relative to its average speed. */
const AIR_PEAK = (() => {
  let peak = 0;
  for (let i = 1; i <= AIR_STEPS; i++) {
    peak = Math.max(peak, (AIR_PROFILE[i] - AIR_PROFILE[i - 1]) * AIR_STEPS);
  }
  return peak;
})();

function airDrop(u: number): number {
  const pos = Math.min(1, Math.max(0, u)) * AIR_STEPS;
  const i = Math.min(AIR_STEPS - 1, Math.floor(pos));
  return AIR_PROFILE[i] + (AIR_PROFILE[i + 1] - AIR_PROFILE[i]) * (pos - i);
}

function smoothstep(u: number): number {
  const t = Math.min(1, Math.max(0, u));
  return t * t * (3 - 2 * t);
}

/** Where the taped tip is at time `t`, in mirrored stage coordinates. */
export function tipAt(path: StickPath, t: number): TipState {
  const { strokes, rest } = path;
  let next = 0;
  while (next < strokes.length && strokes[next].atMs <= t) next++;
  const from = next > 0 ? strokes[next - 1] : null;
  const to = next < strokes.length ? strokes[next] : null;

  const startMs = from?.atMs ?? 0;
  const start = from ?? rest;

  let point: TipState;
  if (to) {
    const gap = to.atMs - startMs;
    const downMs = Math.min(to.downMs, gap * 0.55);
    const upMs = Math.min(gap - downMs, Math.max(downMs * 1.1, 90));
    const top = to.y - to.height;
    const x = start.x + (to.x - start.x) * smoothstep((t - startMs) / (gap * 0.8));
    const downU = (t - (to.atMs - downMs)) / downMs;
    if (downU > 0) {
      point = { x, y: top + to.height * (to.style === 'pad' ? downU * downU : airDrop(downU)) };
    } else {
      const upU = Math.min(1, (t - startMs) / upMs);
      const eased = from?.style === 'pad' ? 1 - (1 - upU) ** 2 : smoothstep(upU);
      point = { x, y: start.y + (top - start.y) * eased };
    }
  } else {
    const settle = smoothstep((t - startMs) / 260);
    point = {
      x: start.x + (rest.x - start.x) * settle,
      y: start.y + (rest.y - start.y) * settle,
    };
  }

  // Hand tremor of a few millimetres.
  point.x += 0.0016 * Math.sin(t * 0.021 + rest.x * 40);
  point.y += 0.0016 * Math.sin(t * 0.027 + rest.x * 70);
  return point;
}

export function isHidden(path: StickPath, t: number): boolean {
  return path.hiddenMs?.some(([from, to]) => t >= from && t <= to) ?? false;
}

/** Peak downward speed of a stroke in stage heights per second. */
export function strokeSpeed(stroke: Stroke): number {
  const peak = stroke.style === 'pad' ? 2 : AIR_PEAK;
  return (peak * stroke.height * 1000) / stroke.downMs;
}

export interface KickStroke {
  atMs: number;
  /** How far the knee rises before the stomp, in stage heights. */
  lift: number;
  downMs: number;
  /** How long the knee takes to rise. */
  upMs?: number;
  /** The leg is only being lowered or shifted, so no drum should sound. */
  silent?: boolean;
}

/** Knee height offset at time `t`: negative while the leg is lifted, zero with the foot down. */
export function kneeOffset(kicks: readonly KickStroke[], t: number): number {
  let offset = 0.0012 * Math.sin(t * 0.006);
  for (const kick of kicks) {
    const upMs = kick.upMs ?? 170;
    const topMs = kick.atMs - kick.downMs;
    if (t <= topMs - upMs || t >= kick.atMs) continue;
    offset -= t < topMs
      ? kick.lift * smoothstep((t - topMs + upMs) / upMs)
      : kick.lift * (1 - ((t - topMs) / kick.downMs) ** 2);
  }
  return offset;
}
