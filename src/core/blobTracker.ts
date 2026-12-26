import { HALF_SQRT_3, tapeChroma } from './hsv';
import type { BlobDetectionResult, CalibrationConfig, ColorRange, DetectedBlob } from './types';

export interface BlobDetectionOptions {
  minStickPixels?: number;
  minFootPixels?: number;
}

const DEFAULT_MIN_STICK_PIXELS = 6;
const DEFAULT_MIN_FOOT_PIXELS = 8;
const MAX_PIXEL_HORIZONTAL_GAP = 2;
const MAX_STICK_CANDIDATES = 8;

/** Lowest share of the tape's colour that still counts. A tip smeared over six times its length keeps this much. */
const MIN_TAPE_SHARE = 0.16;
/** Colour weaker than this on the 0 to 255 scale is not tape in any light. */
const MIN_TAPE_COLOR = 9;

/** Background colour weaker than this does not bend the tape's hue enough to matter. */
const MIN_BACKDROP_COLOR = 18;
const BACKDROP_RATE = 0.25;
/** Blurred tape crosses a pixel in a frame or two. Weak colour that stays is skin or wood. */
const WEAK_SHARE = 0.7;
/** Pixels in the most colourful part of the frame that show how vivid the tape looks right now. */
const VIVID_PIXELS = 8;
const WEAK_RATE = 0.08;

/** Colour below this part of a blob's most vivid pixel does not count towards its position. */
const FAINT_SHARE = 0.5;

const SHARE_BINS = 32;
const MAX_CLUTTER_BIN = 20;
/** Two streaked tips cover well under this share of the frame, so more than this is clutter. */
const CLUTTER_PIXELS = 0.012;
const CLEAN_PIXELS = 0.008;

/**
 * Where tape colour sits on the grey-free colour plane. Mixing tape with a neutral background, as
 * motion blur does, only shortens the distance along this axis. The hue angle stays put, and dark
 * noisy pixels stay near zero instead of reading as fully saturated.
 */
interface TapeModel {
  cos: number;
  sin: number;
  /** Tangent of the hue tolerance. */
  slope: number;
  /** Off-axis allowance for noise. */
  slack: number;
  floor: number;
  /** Turns distance along the axis into a share of the calibrated tape colour. */
  scale: number;
  /** The calibrated tape colour itself. */
  u: number;
  v: number;
}

function tapeModel(range: ColorRange, noise: number): TapeModel {
  const radians = (range.hueCenter * Math.PI) / 180;
  const chroma = tapeChroma(range);
  return {
    cos: Math.cos(radians),
    sin: Math.sin(radians),
    slope: Math.tan((range.hueTolerance * Math.PI) / 180),
    slack: noise,
    floor: Math.max(MIN_TAPE_COLOR, chroma * MIN_TAPE_SHARE, noise * 3.2),
    scale: 1 / chroma,
    u: Math.cos(radians) * chroma,
    v: Math.sin(radians) * chroma,
  };
}

/**
 * Share of tape in a pixel that shows (`u`, `v`) in front of a coloured backdrop, or 0. Blur over a
 * red shirt pulls green tape through brown, so the share is measured from the shirt to the tape.
 */
function shareOverBackdrop(tape: TapeModel, u: number, v: number, backU: number, backV: number): number {
  const axisU = tape.u - backU;
  const axisV = tape.v - backV;
  const length = Math.sqrt(axisU * axisU + axisV * axisV);
  const du = u - backU;
  const dv = v - backV;
  const along = (du * axisU + dv * axisV) / length;
  if (along < tape.floor || along < length * MIN_TAPE_SHARE) return 0;
  const across = Math.abs(dv * axisU - du * axisV) / length;
  return across <= along * tape.slope + tape.slack ? along / length : 0;
}

function getNowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Fast, preallocated RLE connected-component colour blob tracker.
 * Designed to process 160x120 frames in < 1ms without per-frame heap allocation.
 */
export class BlobTracker {
  private mask = new Uint8Array(0);
  /** Share of the calibrated tape colour in each masked pixel. */
  private strength = new Float32Array(0);
  /** Colour behind the sticks at each pixel, learned while no tape is there. */
  private backU = new Float32Array(0);
  private backV = new Float32Array(0);
  private hasBackdrop = false;
  /** More of the frame matched than two tips can cover. */
  private cluttered = false;
  /** Share of the calibrated colour that the tape shows at rest in the current light. */
  private vivid = 1;
  private noiseCounts = new Int32Array(256);
  private shareCounts = new Int32Array(SHARE_BINS);
  private runRow = new Int32Array(0);
  private runStart = new Int32Array(0);
  private runEnd = new Int32Array(0);
  private parent = new Int32Array(0);

  private rowFirstRun = new Int32Array(0);
  private rowLastRun = new Int32Array(0);

  private compArea = new Int32Array(0);
  private compMass = new Float64Array(0);
  private compPeak = new Float32Array(0);
  private compSumX = new Float64Array(0);
  private compSumY = new Float64Array(0);
  private compMinX = new Int32Array(0);
  private compMaxX = new Int32Array(0);
  private compMinY = new Int32Array(0);
  private compMaxY = new Int32Array(0);

  getMask(): Uint8Array {
    return this.mask;
  }

  private ensureCapacity(width: number, height: number): void {
    const pixelCount = width * height;
    if (this.mask.length < pixelCount) {
      this.mask = new Uint8Array(pixelCount);
      this.strength = new Float32Array(pixelCount);
      this.backU = new Float32Array(pixelCount);
      this.backV = new Float32Array(pixelCount);
      this.hasBackdrop = false;
      const maxRuns = Math.max(1024, Math.ceil(pixelCount / 2) + height);
      this.runRow = new Int32Array(maxRuns);
      this.runStart = new Int32Array(maxRuns);
      this.runEnd = new Int32Array(maxRuns);
      this.parent = new Int32Array(maxRuns);
      this.compArea = new Int32Array(maxRuns);
      this.compMass = new Float64Array(maxRuns);
      this.compPeak = new Float32Array(maxRuns);
      this.compSumX = new Float64Array(maxRuns);
      this.compSumY = new Float64Array(maxRuns);
      this.compMinX = new Int32Array(maxRuns);
      this.compMaxX = new Int32Array(maxRuns);
      this.compMinY = new Int32Array(maxRuns);
      this.compMaxY = new Int32Array(maxRuns);
    }

    if (this.rowFirstRun.length < height) {
      this.rowFirstRun = new Int32Array(height);
      this.rowLastRun = new Int32Array(height);
    }
  }

  private findRoot(idx: number): number {
    let root = idx;
    while (this.parent[root] !== root) {
      root = this.parent[root];
    }
    let cur = idx;
    while (cur !== root) {
      const next = this.parent[cur];
      this.parent[cur] = root;
      cur = next;
    }
    return root;
  }

  private unionRuns(a: number, b: number): void {
    const ra = this.findRoot(a);
    const rb = this.findRoot(b);
    if (ra === rb) return;
    if (ra < rb) {
      this.parent[rb] = ra;
    } else {
      this.parent[ra] = rb;
    }
  }

  private extractBlobs(
    targetMaskValue: number,
    width: number,
    height: number,
    minPixels: number,
    maxBlobs: number,
  ): DetectedBlob[] {
    let runCount = 0;
    const mask = this.mask;

    for (let y = 0; y < height; y++) {
      this.rowFirstRun[y] = runCount;
      const rowOffset = y * width;
      let x = 0;

      while (x < width) {
        if (mask[rowOffset + x] !== targetMaskValue) {
          x++;
          continue;
        }
        const start = x;
        x++;
        while (x < width && mask[rowOffset + x] === targetMaskValue) {
          x++;
        }
        const end = x - 1;
        const runIdx = runCount++;
        this.runRow[runIdx] = y;
        this.runStart[runIdx] = start;
        this.runEnd[runIdx] = end;
        this.parent[runIdx] = runIdx;
      }

      this.rowLastRun[y] = runCount;

      const curStart = this.rowFirstRun[y];
      const curEnd = this.rowLastRun[y];
      if (curStart === curEnd) continue;

      // Connect overlapping runs from row y - 1 and y - 2 (bridging 1-row motion blur gaps).
      const minPrevRow = y >= 2 ? y - 2 : y >= 1 ? y - 1 : 0;
      for (let py = y - 1; py >= minPrevRow; py--) {
        const prevStart = this.rowFirstRun[py];
        const prevEnd = this.rowLastRun[py];
        if (prevStart === prevEnd) continue;

        let pi = prevStart;
        for (let ci = curStart; ci < curEnd; ci++) {
          const cStart = this.runStart[ci] - MAX_PIXEL_HORIZONTAL_GAP;
          const cEnd = this.runEnd[ci] + MAX_PIXEL_HORIZONTAL_GAP;

          while (pi < prevEnd && this.runEnd[pi] < cStart) {
            pi++;
          }
          let scan = pi;
          while (scan < prevEnd && this.runStart[scan] <= cEnd) {
            this.unionRuns(ci, scan);
            scan++;
          }
        }
      }
    }

    if (runCount === 0) {
      return [];
    }

    const roots: number[] = [];
    for (let i = 0; i < runCount; i++) {
      const r = this.findRoot(i);
      if (r === i) {
        this.compArea[i] = 0;
        this.compMass[i] = 0;
        this.compPeak[i] = 0;
        this.compSumX[i] = 0;
        this.compSumY[i] = 0;
        this.compMinX[i] = width;
        this.compMaxX[i] = -1;
        this.compMinY[i] = height;
        this.compMaxY[i] = -1;
        roots.push(i);
      }
    }

    for (let i = 0; i < runCount; i++) {
      const r = this.findRoot(i);
      const x0 = this.runStart[i];
      const x1 = this.runEnd[i];
      const y = this.runRow[i];
      this.compArea[r] += x1 - x0 + 1;
      let peak = this.compPeak[r];
      for (let p = y * width + x0; p <= y * width + x1; p++) if (this.strength[p] > peak) peak = this.strength[p];
      this.compPeak[r] = peak;
      if (x0 < this.compMinX[r]) this.compMinX[r] = x0;
      if (x1 > this.compMaxX[r]) this.compMaxX[r] = x1;
      if (y < this.compMinY[r]) this.compMinY[r] = y;
      if (y > this.compMaxY[r]) this.compMaxY[r] = y;
    }

    // A tip can touch the hand or the stick, which hold less of the colour. Weigh them out.
    for (let i = 0; i < runCount; i++) {
      const r = this.findRoot(i);
      const y = this.runRow[i];
      const faint = this.compPeak[r] * FAINT_SHARE;
      let mass = 0;
      let massX = 0;
      for (let x = this.runStart[i]; x <= this.runEnd[i]; x++) {
        const share = this.strength[y * width + x];
        if (share <= faint) continue;
        const weight = (share - faint) / (1 - FAINT_SHARE);
        mass += weight;
        massX += weight * x;
      }
      this.compMass[r] += mass;
      this.compSumX[r] += massX;
      this.compSumY[r] += mass * y;
    }

    const blobs: DetectedBlob[] = [];
    for (let i = 0; i < roots.length; i++) {
      const r = roots[i];
      const area = this.compArea[r];
      if (area < minPixels) continue;

      blobs.push({
        x: (this.compSumX[r] / this.compMass[r] + 0.5) / width,
        y: (this.compSumY[r] / this.compMass[r] + 0.5) / height,
        area,
        mass: this.compMass[r],
        peak: this.compPeak[r],
        minX: this.compMinX[r] / width,
        minY: this.compMinY[r] / height,
        maxX: (this.compMaxX[r] + 1) / width,
        maxY: (this.compMaxY[r] + 1) / height,
      });
    }

    blobs.sort((a, b) => b.mass - a.mass);
    return blobs.length > maxBlobs ? blobs.slice(0, maxBlobs) : blobs;
  }

  detect(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    calibration: CalibrationConfig,
    options: BlobDetectionOptions = {},
  ): BlobDetectionResult {
    const startMs = getNowMs();
    const { stick, foot } = calibration;

    if ((!stick && !foot) || width <= 0 || height <= 0) {
      if (this.mask.length > 0) this.mask.fill(0);
      return { sticks: [], foot: null, durationMs: getNowMs() - startMs };
    }

    this.ensureCapacity(width, height);
    const noise = this.measureColorNoise(rgba, width, height);
    this.classify(rgba, width * height, stick && tapeModel(stick, noise), foot && tapeModel(foot, noise));
    this.followLight();
    this.dropClutter(width * height);

    const sticks = stick
      ? this.extractBlobs(1, width, height, options.minStickPixels ?? DEFAULT_MIN_STICK_PIXELS, MAX_STICK_CANDIDATES)
      : [];
    const feet = foot
      ? this.extractBlobs(2, width, height, options.minFootPixels ?? DEFAULT_MIN_FOOT_PIXELS, 1)
      : [];

    return { sticks, foot: feet[0] ?? null, durationMs: getNowMs() - startMs };
  }

  /**
   * Colour noise of this frame, from how much neighbouring pixels differ. Most neighbours belong to
   * the same surface, so the median ignores edges.
   */
  private measureColorNoise(rgba: Uint8ClampedArray, width: number, height: number): number {
    const counts = this.noiseCounts.fill(0);
    let total = 0;
    for (let y = 2; y < height; y += 5) {
      for (let x = y % 3; x < width - 1; x += 3) {
        const p = (y * width + x) * 4;
        const here = 2 * rgba[p] - rgba[p + 1] - rgba[p + 2];
        const next = 2 * rgba[p + 4] - rgba[p + 5] - rgba[p + 6];
        const diff = here > next ? here - next : next - here;
        counts[diff > 255 ? 255 : diff]++;
        total++;
      }
    }
    let seen = 0;
    let median = 0;
    while (median < 255 && (seen += counts[median]) * 2 < total) median++;
    // The difference is doubled (2R - G - B) and spans two pixels.
    return median * 0.5 * 1.05;
  }

  /** Rises at once when a tip is sharp, and falls slowly while both are blurred. */
  private followLight(): void {
    let bin = SHARE_BINS;
    for (let seen = 0; bin > 0 && seen < VIVID_PIXELS; ) seen += this.shareCounts[--bin];
    if (bin === 0) return;
    const now = bin / SHARE_BINS;
    this.vivid = now > this.vivid ? now : this.vivid + (now - this.vivid) * 0.05;
  }

  /**
   * Skin beside orange tape, or a wooden stick, has the tape's hue with less colour. When far more
   * pixels match than two tips can cover, raise the floor until the weak ones are gone. If the
   * clutter is as vivid as the tape, keep the low floor and let the tracker tell them apart.
   */
  private dropClutter(pixels: number): void {
    const counts = this.shareCounts;
    let matching = 0;
    for (let bin = 0; bin < SHARE_BINS; bin++) matching += counts[bin];
    this.cluttered = matching > pixels * CLEAN_PIXELS;
    if (matching <= pixels * CLUTTER_PIXELS) return;
    let floorBin = 0;
    while (floorBin < MAX_CLUTTER_BIN && matching > pixels * CLEAN_PIXELS) matching -= counts[floorBin++];
    if (matching > pixels * CLEAN_PIXELS) return;
    const floor = floorBin / SHARE_BINS;
    for (let i = 0; i < pixels; i++) {
      if (this.mask[i] === 1 && this.strength[i] < floor) this.mask[i] = 0;
    }
  }

  private classify(rgba: Uint8ClampedArray, pixels: number, stick: TapeModel | null, foot: TapeModel | null): void {
    const { mask, strength, backU, backV } = this;
    const rate = this.hasBackdrop ? BACKDROP_RATE : 1;
    this.hasBackdrop = true;
    const minBackdrop = Math.max(MIN_BACKDROP_COLOR, stick ? stick.slack * 2 : 0) ** 2;
    const weak = this.cluttered ? WEAK_SHARE * this.vivid : 0;
    const shares = this.shareCounts.fill(0);
    for (let i = 0; i < pixels; i++) {
      const p = i * 4;
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const u = rgba[p] - (g + b) * 0.5;
      const v = (g - b) * HALF_SQRT_3;

      const bu = backU[i];
      const bv = backV[i];
      let role = 0;
      let level = 0;
      let offAxis = 0;
      if (stick) {
        if (bu * bu + bv * bv > minBackdrop) {
          level = shareOverBackdrop(stick, u, v, bu, bv);
          if (level > 0) role = 1;
        } else {
          const along = u * stick.cos + v * stick.sin;
          if (along >= stick.floor) {
            const across = Math.abs(v * stick.cos - u * stick.sin);
            if (across <= along * stick.slope + stick.slack) {
              role = 1;
              level = along * stick.scale;
              offAxis = across / along;
            }
          }
        }
      }
      if (foot) {
        const along = u * foot.cos + v * foot.sin;
        if (along >= foot.floor) {
          const across = Math.abs(v * foot.cos - u * foot.sin);
          if (across <= along * foot.slope + foot.slack && (role === 0 || across / along < offAxis)) {
            role = 2;
            level = along * foot.scale;
          }
        }
      }
      const learn = role === 0 ? rate : level < weak ? Math.min(rate, WEAK_RATE) : 0;
      if (learn > 0) {
        backU[i] = bu + (u - bu) * learn;
        backV[i] = bv + (v - bv) * learn;
      }
      mask[i] = role;
      if (role === 0) continue;
      strength[i] = level;
      if (role === 1) shares[level >= 1 ? SHARE_BINS - 1 : (level * SHARE_BINS) | 0]++;
    }
  }
}
