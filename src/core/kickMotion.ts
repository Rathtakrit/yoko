import type { HitEvent, HitZone, KickConfig } from './types';

export interface KickMotionSample {
  /** Normalized live motion meter [0, 1]. */
  level: number;
  /** Vertical speed of the moving edges in scan rows per 1/30 s (+ = downward, - = upward). */
  signedFlow: number;
  /** Mean brightness change inside the KICK zone, without exposure changes and camera noise. */
  energy: number;
  hit: HitEvent | null;
  armed: boolean;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

const IDLE_SAMPLE: KickMotionSample = {
  level: 0,
  signedFlow: 0,
  energy: 0,
  hit: null,
  armed: true,
};

/** Each frame is compared with one about this much older, so a kick looks the same at any frame rate. */
const SPAN_MS = 25;
/** Flow is judged as if every comparison spanned this long. */
const FLOW_MS = 1000 / 30;
/** Older frames say nothing about the motion right now. */
const MAX_SPAN_MS = 120;
const MIN_CHANGE = 4;
const MIN_SLOPE = 2.5;

/** A stomp moves the leg this many scan rows in `FLOW_MS`. A leg being lowered is slower. */
const STOMP_FLOW = 0.8;
/** Cells along the leg's edge that must move together. */
const STOMP_CELLS = 3.5;
/** Mean brightness change over the zone, without camera noise. */
const SHAKE_ENERGY = 3.7;
const STOMP_COOLDOWN_MS = 110;
const SHAKE_COOLDOWN_MS = 165;
/** The motion must fall below this part of the trigger level before the next kick. */
const REARM = 0.4;

/** Brightness is averaged over this many columns. A leg's edge is mostly level, so only noise is lost. */
const CELL = 4;

interface LumaFrame {
  atMs: number;
  /** Brightness, or NaN where a stick was in the way. */
  cells: Float32Array;
}

function hasStick(mask: Uint8Array, at: number): boolean {
  for (let k = 0; k < CELL; k++) if (mask[at + k] === 1) return true;
  return false;
}

/**
 * Tracks tape-free leg, thigh, knee, or foot motion inside the KICK zone
 * using exposure-compensated temporal luminance diff and 1D vertical optical flow.
 */
export class KickMotionDetector {
  /** Recent frames, oldest first. */
  private frames: LumaFrame[] = [];
  private spare: Float32Array[] = [];
  private changes = new Float32Array(0);
  private edges = new Uint8Array(0);
  private readonly counts = new Uint32Array(2048);
  private lastZoneKey = '';
  private lastHitMs = -Infinity;
  private armed = true;
  private nextHitId = 100000;

  reset(): void {
    this.forget();
    this.lastHitMs = -Infinity;
    this.armed = true;
  }

  private forget(): void {
    for (const frame of this.frames) this.spare.push(frame.cells);
    this.frames = [];
  }

  /** The newest frame that is old enough to compare with. Drops the ones before it. */
  private reference(nowMs: number): LumaFrame | null {
    const gapMs = this.frames.length > 0 ? nowMs - this.frames[this.frames.length - 1].atMs : 0;
    if (gapMs < 0 || gapMs > MAX_SPAN_MS) this.forget();
    const { frames } = this;
    while (frames.length > 1 && nowMs - frames[1].atMs >= SPAN_MS) this.spare.push(frames.shift()!.cells);
    return frames[0] ?? null;
  }

  /** Brightness step per row, averaged over both frames so that a fast edge is not misread. */
  private slope(past: Float32Array, now: Float32Array, i: number, columns: number): number {
    return (now[i + columns] - now[i - columns] + past[i + columns] - past[i - columns]) * 0.25;
  }

  /** Median of `|value + offset|` over the `used` values that are not NaN, to a quarter step. */
  private median(values: Float32Array, used: number, offset: number): number {
    const counts = this.counts.fill(0);
    for (const value of values) {
      if (!Number.isNaN(value)) counts[Math.min(counts.length - 1, (Math.abs(value + offset) * 4) | 0)]++;
    }
    let bin = 0;
    for (let seen = counts[0]; seen * 2 < used; ) seen += counts[++bin];
    return (bin + 0.5) / 4;
  }

  process(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    kickZone: HitZone,
    config: KickConfig,
    nowMs: number,
    stickMask: Uint8Array | null = null,
  ): KickMotionSample {
    if (config.mode === 'color' || width <= 2 || height <= 2) {
      this.forget();
      return IDLE_SAMPLE;
    }

    const x0 = clamp(Math.floor(kickZone.x * width), 0, width - 1);
    const x1 = clamp(Math.ceil((kickZone.x + kickZone.width) * width) - 1, x0, width - 1);
    const y0 = clamp(Math.floor(kickZone.y * height), 1, height - 2);
    const y1 = clamp(Math.ceil((kickZone.y + kickZone.height) * height) - 1, y0, height - 2);

    const columns = Math.floor((x1 - x0 + 1) / CELL);
    const rows = y1 - y0 + 3;
    const zoneKey = `${x0}:${x1}:${y0}:${y1}:${width}x${height}`;
    if (this.lastZoneKey !== zoneKey) {
      this.lastZoneKey = zoneKey;
      this.frames = [];
      this.spare = [];
    }

    const past = this.reference(nowMs);
    const cells = this.spare.pop() ?? new Float32Array(columns * rows);
    this.frames.push({ atMs: nowMs, cells });
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const at = (y0 - 1 + row) * width + x0 + column * CELL;
        if (stickMask && hasStick(stickMask, at)) {
          cells[row * columns + column] = Number.NaN;
          continue;
        }
        let p = at * 4;
        let sum = 0;
        for (let k = 0; k < CELL; k++, p += 4) sum += rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29;
        cells[row * columns + column] = sum / (256 * CELL);
      }
    }
    if (!past || nowMs <= past.atMs) return IDLE_SAMPLE;

    if (this.changes.length !== cells.length) {
      this.changes = new Float32Array(cells.length);
      this.edges = new Uint8Array(cells.length);
    }
    const { changes } = this;
    let used = 0;
    // The first and last rows only serve the slope.
    changes.fill(Number.NaN);
    for (let i = columns; i < changes.length - columns; i++) {
      changes[i] = cells[i] - past.cells[i];
      if (Number.isNaN(changes[i])) continue;
      used++;
    }
    if (used < 4) return IDLE_SAMPLE;

    // The room or the exposure changes every cell alike, and a leg changes only some, so the median
    // is the room. A mean would drift with a big stomp and make the still cells look noisy.
    const room = this.median(changes, used, 256) - 256;
    for (let i = 0; i < changes.length; i++) changes[i] -= room;
    const noise = this.median(changes, used, 0);

    // Only edges that moved say how fast the leg goes. Still furniture and dim light do not dilute them.
    const minChange = Math.max(MIN_CHANGE, noise * 4);
    const minSlope = Math.max(MIN_SLOPE, noise * 1.5);
    let num = 0;
    let den = 0;
    let moving = 0;
    let movedSum = 0;
    const edges = this.edges.fill(0);
    for (let i = columns; i < changes.length - columns; i++) {
      const change = Math.abs(changes[i]);
      if (!(change >= minChange)) continue;
      movedSum += change;
      if (!(Math.abs(this.slope(past.cells, cells, i, columns)) >= minSlope)) continue;
      moving++;
      // Noise helped some of these cells over the limit, so their neighbours have a say in the speed.
      const column = i % columns;
      edges[i - columns] = edges[i] = edges[i + columns] = 1;
      if (column > 0) edges[i - 1] = 1;
      if (column < columns - 1) edges[i + 1] = 1;
    }
    for (let i = columns; i < changes.length - columns; i++) {
      if (edges[i] === 0 || Number.isNaN(changes[i])) continue;
      const slope = this.slope(past.cells, cells, i, columns);
      if (!(Math.abs(slope) >= minSlope)) continue;
      num += changes[i] * slope;
      den += slope * slope;
    }

    const signedFlow = den > 0 ? (-num / den) * (FLOW_MS / (nowMs - past.atMs)) : 0;
    const energy = movedSum / used;

    // 1 is strictest, 10 most sensitive.
    const scale = 1.65 - (clamp(Math.round(config.sensitivity), 1, 10) - 1) * 0.13;
    const isStomp = config.mode === 'stomp';
    const strength = isStomp
      ? Math.min(signedFlow / (STOMP_FLOW * scale), moving / (STOMP_CELLS * scale))
      : energy / (SHAKE_ENERGY * scale);

    let hit: HitEvent | null = null;
    if (this.armed && strength >= 1 && nowMs - this.lastHitMs >= (isStomp ? STOMP_COOLDOWN_MS : SHAKE_COOLDOWN_MS)) {
      hit = {
        id: this.nextHitId++,
        zone: 'kick',
        tracker: 'kick-motion',
        timestampMs: nowMs,
        soundMs: nowMs,
        x: kickZone.x + kickZone.width * 0.5,
        y: kickZone.y + kickZone.height * 0.5,
        vy: Math.round((isStomp ? signedFlow : energy) * 100) / 100,
      };
      this.lastHitMs = nowMs;
      this.armed = false;
    } else if (strength < REARM) {
      this.armed = true;
    }

    return { level: clamp(strength, 0, 1), signedFlow, energy, hit, armed: this.armed };
  }
}
