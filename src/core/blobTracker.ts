import { hueDistance } from './hsv';
import type { BlobDetectionResult, CalibrationConfig, ColorRange, DetectedBlob } from './types';

export interface BlobDetectionOptions {
  minStickPixels?: number;
  minFootPixels?: number;
}

const DEFAULT_MIN_STICK_PIXELS = 6;
const DEFAULT_MIN_FOOT_PIXELS = 8;
const MAX_PIXEL_HORIZONTAL_GAP = 2;

function getNowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Fast, preallocated RLE connected-component HSV blob tracker.
 * Designed to process 160x120 frames in < 1ms without per-frame heap allocation.
 */
export class BlobTracker {
  private mask = new Uint8Array(0);
  private runRow = new Int32Array(0);
  private runStart = new Int32Array(0);
  private runEnd = new Int32Array(0);
  private parent = new Int32Array(0);

  private rowFirstRun = new Int32Array(0);
  private rowLastRun = new Int32Array(0);

  private compArea = new Int32Array(0);
  private compSumX = new Float64Array(0);
  private compSumY = new Float64Array(0);
  private compMinX = new Int32Array(0);
  private compMaxX = new Int32Array(0);
  private compMinY = new Int32Array(0);
  private compMaxY = new Int32Array(0);

  private ensureCapacity(width: number, height: number): void {
    const pixelCount = width * height;
    if (this.mask.length < pixelCount) {
      this.mask = new Uint8Array(pixelCount);
      const maxRuns = Math.max(1024, Math.ceil(pixelCount / 2) + height);
      this.runRow = new Int32Array(maxRuns);
      this.runStart = new Int32Array(maxRuns);
      this.runEnd = new Int32Array(maxRuns);
      this.parent = new Int32Array(maxRuns);
      this.compArea = new Int32Array(maxRuns);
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
      const len = x1 - x0 + 1;

      this.compArea[r] += len;
      this.compSumX[r] += len * ((x0 + x1) * 0.5);
      this.compSumY[r] += len * y;
      if (x0 < this.compMinX[r]) this.compMinX[r] = x0;
      if (x1 > this.compMaxX[r]) this.compMaxX[r] = x1;
      if (y < this.compMinY[r]) this.compMinY[r] = y;
      if (y > this.compMaxY[r]) this.compMaxY[r] = y;
    }

    const blobs: DetectedBlob[] = [];
    for (let i = 0; i < roots.length; i++) {
      const r = roots[i];
      const area = this.compArea[r];
      if (area < minPixels) continue;

      blobs.push({
        x: (this.compSumX[r] / area + 0.5) / width,
        y: (this.compSumY[r] / area + 0.5) / height,
        area,
        minX: this.compMinX[r] / width,
        minY: this.compMinY[r] / height,
        maxX: (this.compMaxX[r] + 1) / width,
        maxY: (this.compMaxY[r] + 1) / height,
      });
    }

    blobs.sort((a, b) => b.area - a.area);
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
    const stickRange = calibration.stick;
    const footRange = calibration.foot;

    if ((!stickRange && !footRange) || width <= 0 || height <= 0) {
      return { sticks: [], foot: null, durationMs: getNowMs() - startMs };
    }

    this.ensureCapacity(width, height);
    const totalPixels = width * height;
    const mask = this.mask;

    const minV = Math.min(
      stickRange ? stickRange.minValue * 255 : 256,
      footRange ? footRange.minValue * 255 : 256,
    );
    const minS = Math.min(
      stickRange ? stickRange.minSaturation : 2,
      footRange ? footRange.minSaturation : 2,
    );

    const stickMinV = stickRange ? stickRange.minValue * 255 : 256;
    const stickMaxV =
      stickRange?.maxValue !== undefined ? stickRange.maxValue * 255 : 255;
    const stickMinS = stickRange ? stickRange.minSaturation : 2;
    const stickHue = stickRange ? stickRange.hueCenter : 0;
    const stickTol = stickRange ? stickRange.hueTolerance : 0;

    const footMinV = footRange ? footRange.minValue * 255 : 256;
    const footMaxV =
      footRange?.maxValue !== undefined ? footRange.maxValue * 255 : 255;
    const footMinS = footRange ? footRange.minSaturation : 2;
    const footHue = footRange ? footRange.hueCenter : 0;
    const footTol = footRange ? footRange.hueTolerance : 0;

    for (let i = 0; i < totalPixels; i++) {
      const p = i * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];

      const max = r > g ? (r > b ? r : b) : g > b ? g : b;
      if (max < minV || max === 0) {
        mask[i] = 0;
        continue;
      }

      const min = r < g ? (r < b ? r : b) : g < b ? g : b;
      const delta = max - min;
      const s = delta / max;
      if (s < minS) {
        mask[i] = 0;
        continue;
      }

      let h = 0;
      if (delta > 0) {
        if (max === r) {
          h = 60 * (((g - b) / delta) % 6);
        } else if (max === g) {
          h = 60 * ((b - r) / delta + 2);
        } else {
          h = 60 * ((r - g) / delta + 4);
        }
        if (h < 0) h += 360;
      }

      let stickDist = 999;
      if (
        stickRange &&
        max >= stickMinV &&
        max <= stickMaxV &&
        s >= stickMinS
      ) {
        const d = hueDistance(h, stickHue);
        if (d <= stickTol) stickDist = d;
      }

      let footDist = 999;
      if (
        footRange &&
        max >= footMinV &&
        max <= footMaxV &&
        s >= footMinS
      ) {
        const d = hueDistance(h, footHue);
        if (d <= footTol) footDist = d;
      }

      if (stickDist <= stickTol && footDist <= footTol) {
        mask[i] = stickDist <= footDist ? 1 : 2;
      } else if (stickDist <= stickTol) {
        mask[i] = 1;
      } else if (footDist <= footTol) {
        mask[i] = 2;
      } else {
        mask[i] = 0;
      }
    }

    const sticks = stickRange
      ? this.extractBlobs(
          1,
          width,
          height,
          options.minStickPixels ?? DEFAULT_MIN_STICK_PIXELS,
          2,
        )
      : [];

    const footBlobs = footRange
      ? this.extractBlobs(
          2,
          width,
          height,
          options.minFootPixels ?? DEFAULT_MIN_FOOT_PIXELS,
          1,
        )
      : [];

    return {
      sticks,
      foot: footBlobs[0] ?? null,
      durationMs: getNowMs() - startMs,
    };
  }
}

export function matchSingleRange(
  r: number,
  g: number,
  b: number,
  range: ColorRange,
): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const v = max / 255;
  if (v < range.minValue) return false;
  if (range.maxValue !== undefined && v > range.maxValue) return false;
  const delta = max - min;
  if (max === 0 || delta === 0) return range.minSaturation <= 0;
  if (delta / max < range.minSaturation) return false;
  let h = 0;
  if (max === r) h = 60 * (((g - b) / delta) % 6);
  else if (max === g) h = 60 * ((b - r) / delta + 2);
  else h = 60 * ((r - g) / delta + 4);
  if (h < 0) h += 360;
  return hueDistance(h, range.hueCenter) <= range.hueTolerance;
}
