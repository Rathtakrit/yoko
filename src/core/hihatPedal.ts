import type { HiHatPedalConfig, PedalZone } from './types';

export interface HiHatPedalSample {
  /** Normalized hi-hat pedal openness [0, 1]. */
  openness: number;
  /** True on the frame the pedal closes from an open state. */
  choked: boolean;
  /** True when a clear horizontal thigh/leg edge is tracked inside the zone. */
  tracking: boolean;
  /** Normalized Y position [0, 1] inside the pedal zone (0 = top, 1 = bottom). */
  edgeNormY: number | null;
  /** Resting closed normalized Y baseline [0, 1] inside the pedal zone. */
  baselineNormY: number | null;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

const MIN_ROW_VALID_PIXELS = 4;
const MIN_EDGE_GRADIENT = 8;
const WARMUP_TRACKED_FRAMES = 10;

/**
 * Tracks relative thigh-height lift inside the HH PEDAL zone via exposure-invariant
 * vertical edge gradients, without requiring color tape or per-frame allocations.
 */
export class HiHatPedalDetector {
  private rowMean = new Float32Array(0);
  private rowGrad = new Float32Array(0);
  private lastZoneKey = '';
  private baselineNormY: number | null = null;
  private warmupFrames = 0;
  private forceCalibrate = false;
  private openness = 0;
  private wasOpen = false;

  /** Marks the next tracked frame as the resting closed baseline. */
  calibrateClosed(): void {
    this.forceCalibrate = true;
  }

  /** Clears learned baseline, openness, and choke state. */
  reset(): void {
    this.lastZoneKey = '';
    this.baselineNormY = null;
    this.warmupFrames = 0;
    this.forceCalibrate = false;
    this.openness = 0;
    this.wasOpen = false;
  }

  private ensureCapacity(height: number): void {
    if (this.rowMean.length < height) {
      this.rowMean = new Float32Array(height);
      this.rowGrad = new Float32Array(height);
    }
  }

  process(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    pedalZone: PedalZone,
    config: HiHatPedalConfig,
    stickMask: Uint8Array | null = null,
  ): HiHatPedalSample {
    if (!config.enabled || width <= 2 || height <= 2) {
      this.openness = 0;
      this.wasOpen = false;
      return {
        openness: 0,
        choked: false,
        tracking: false,
        edgeNormY: null,
        baselineNormY: this.baselineNormY,
      };
    }

    const x0 = clamp(Math.floor(pedalZone.x * width), 0, width - 1);
    const x1 = clamp(Math.ceil((pedalZone.x + pedalZone.width) * width) - 1, x0, width - 1);
    const y0 = clamp(Math.floor(pedalZone.y * height), 1, height - 2);
    const y1 = clamp(Math.ceil((pedalZone.y + pedalZone.height) * height) - 1, y0, height - 2);
    const zoneKey = `${x0}:${x1}:${y0}:${y1}:${width}x${height}`;

    if (this.lastZoneKey !== zoneKey) {
      this.lastZoneKey = zoneKey;
      this.baselineNormY = null;
      this.warmupFrames = 0;
      this.openness = 0;
      this.wasOpen = false;
    }

    this.ensureCapacity(height);
    const rowMean = this.rowMean;
    const rowGrad = this.rowGrad;

    for (let y = y0 - 1; y <= y1 + 1; y++) {
      const rowOffset = y * width;
      let sum = 0;
      let count = 0;
      for (let x = x0; x <= x1; x++) {
        const idx = rowOffset + x;
        if (stickMask !== null && stickMask[idx] === 1) continue;
        const p = idx * 4;
        sum += (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
        count++;
      }
      rowMean[y] = count >= MIN_ROW_VALID_PIXELS ? sum / count : Number.NaN;
    }

    let maxGrad = 0;
    for (let y = y0; y <= y1; y++) {
      const prev = rowMean[y - 1];
      const next = rowMean[y + 1];
      if (Number.isNaN(prev) || Number.isNaN(next)) {
        rowGrad[y] = -1;
        continue;
      }
      const g = Math.abs(next - prev);
      rowGrad[y] = g;
      if (g > maxGrad) {
        maxGrad = g;
      }
    }

    if (maxGrad < MIN_EDGE_GRADIENT) {
      this.openness = Math.max(0, this.openness * 0.72);
      if (this.openness < 0.01) {
        this.openness = 0;
      }
      if (this.openness <= 0.12) {
        this.wasOpen = false;
      }
      return {
        openness: Math.round(this.openness * 1000) / 1000,
        choked: false,
        tracking: false,
        edgeNormY: null,
        baselineNormY: this.baselineNormY,
      };
    }

    const gradThreshold = maxGrad * 0.35;
    let weightSum = 0;
    let weightedYSum = 0;
    for (let y = y0; y <= y1; y++) {
      const g = rowGrad[y];
      if (g < gradThreshold) continue;
      const w = g * g;
      weightSum += w;
      weightedYSum += y * w;
    }

    const weightedY = weightSum > 0 ? weightedYSum / weightSum : (y0 + y1) * 0.5;
    const yRange = Math.max(1, y1 - y0);
    const edgeNormY = clamp((weightedY - y0) / yRange, 0, 1);

    if (this.baselineNormY === null || this.forceCalibrate) {
      const recalibrating = this.forceCalibrate;
      this.baselineNormY = edgeNormY;
      this.warmupFrames = 1;
      this.forceCalibrate = false;
      if (recalibrating) {
        this.openness = 0;
        this.wasOpen = false;
      }
    } else if (this.warmupFrames < WARMUP_TRACKED_FRAMES) {
      this.baselineNormY = Math.max(this.baselineNormY, edgeNormY);
      this.warmupFrames++;
    } else if (edgeNormY > this.baselineNormY) {
      // Only adapt baseline downward so holding the thigh open never drifts closed.
      this.baselineNormY += (edgeNormY - this.baselineNormY) * 0.04;
    }

    const sens = clamp(Math.round(config.sensitivity), 1, 10);
    const lift = this.baselineNormY - edgeNormY;
    const fullOpenLift = clamp(0.38 - (sens - 1) * 0.025, 0.14, 0.38);
    const deadzone = Math.min(0.055, fullOpenLift * 0.22);
    const raw = clamp((lift - deadzone) / Math.max(0.05, fullOpenLift - deadzone), 0, 1);

    const alpha = raw < this.openness ? 0.55 : 0.35;
    this.openness += (raw - this.openness) * alpha;
    if (this.openness < 0.01) {
      this.openness = 0;
    } else if (this.openness > 0.99) {
      this.openness = 1;
    }

    let choked = false;
    if (this.openness >= 0.22) {
      this.wasOpen = true;
    } else if (this.wasOpen && this.openness <= 0.12) {
      choked = true;
      this.wasOpen = false;
    }

    return {
      openness: Math.round(this.openness * 1000) / 1000,
      choked,
      tracking: true,
      edgeNormY,
      baselineNormY: this.baselineNormY,
    };
  }
}
