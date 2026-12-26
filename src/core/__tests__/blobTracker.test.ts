import { describe, expect, it } from 'vitest';
import { BlobTracker } from '../blobTracker';
import type { CalibrationConfig } from '../types';

function drawFilledCircle(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number,
): void {
  const rSq = radius * radius;
  const xMin = Math.max(0, Math.floor(cx - radius));
  const xMax = Math.min(width - 1, Math.ceil(cx + radius));
  const yMin = Math.max(0, Math.floor(cy - radius));
  const yMax = Math.min(height - 1, Math.ceil(cy + radius));

  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= rSq) {
        const idx = (y * width + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }
  }
}

function createBackgroundFrame(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      // Neutral dim room background (low saturation)
      const base = 35 + ((x * 3 + y * 5) % 50);
      rgba[idx] = base;
      rgba[idx + 1] = base + 3;
      rgba[idx + 2] = base + 6;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

const TEST_CALIBRATION: CalibrationConfig = {
  // Neon green sticks (~120°)
  stick: {
    hueCenter: 120,
    hueTolerance: 22,
    minSaturation: 0.45,
    minValue: 0.35,
    sampleHex: '#22ee44',
  },
  // Bright magenta/pink foot marker (~315°)
  foot: {
    hueCenter: 315,
    hueTolerance: 22,
    minSaturation: 0.45,
    minValue: 0.35,
    sampleHex: '#f030b8',
  },
};

describe('BlobTracker', () => {
  it('detects two separate stick blobs and one foot blob while filtering tiny noise', () => {
    const width = 160;
    const height = 120;
    const rgba = createBackgroundFrame(width, height);

    // Left stick around (40, 30), Right stick around (120, 42)
    drawFilledCircle(rgba, width, height, 40, 30, 5, 30, 235, 50);
    drawFilledCircle(rgba, width, height, 120, 42, 4, 40, 240, 55);
    // Foot around (80, 95)
    drawFilledCircle(rgba, width, height, 80, 95, 6, 235, 40, 180);

    // Inject 2-pixel green noise dot (below default minStickPixels=6)
    const nIdx = (10 * width + 10) * 4;
    rgba[nIdx] = 30;
    rgba[nIdx + 1] = 240;
    rgba[nIdx + 2] = 40;
    rgba[nIdx + 4] = 30;
    rgba[nIdx + 5] = 240;
    rgba[nIdx + 6] = 40;

    const tracker = new BlobTracker();
    const res = tracker.detect(rgba, width, height, TEST_CALIBRATION);

    expect(res.sticks).toHaveLength(2);
    const sortedSticks = [...res.sticks].sort((a, b) => a.x - b.x);
    expect(sortedSticks[0].x).toBeCloseTo(40.5 / width, 2);
    expect(sortedSticks[0].y).toBeCloseTo(30.5 / height, 2);
    expect(sortedSticks[1].x).toBeCloseTo(120.5 / width, 2);
    expect(sortedSticks[1].y).toBeCloseTo(42.5 / height, 2);

    expect(res.foot).not.toBeNull();
    expect(res.foot!.x).toBeCloseTo(80.5 / width, 2);
    expect(res.foot!.y).toBeCloseTo(95.5 / height, 2);
  });

  it('finds a tip whose colour is smeared to a quarter by motion blur', () => {
    const rgba = createBackgroundFrame(160, 120);
    for (let y = 30; y < 54; y++) {
      for (let x = 40; x < 45; x++) {
        const p = (y * 160 + x) * 4;
        rgba[p] = rgba[p] * 0.75 + 30 * 0.25;
        rgba[p + 1] = rgba[p + 1] * 0.75 + 235 * 0.25;
        rgba[p + 2] = rgba[p + 2] * 0.75 + 50 * 0.25;
      }
    }
    const { sticks } = new BlobTracker().detect(rgba, 160, 120, TEST_CALIBRATION);
    expect(sticks).toHaveLength(1);
    expect(sticks[0].x).toBeCloseTo(42.5 / 160, 2);
    expect(sticks[0].y).toBeCloseTo(42 / 120, 2);
    expect(sticks[0].peak).toBeLessThan(0.4);
  });

  it('finds a blurred tip in front of a coloured shirt', () => {
    const rgba = createBackgroundFrame(160, 120);
    drawFilledCircle(rgba, 160, 120, 80, 60, 45, 168, 50, 58);
    const tracker = new BlobTracker();
    expect(tracker.detect(rgba, 160, 120, TEST_CALIBRATION).sticks).toHaveLength(0);
    // A third of green tape over that red looks brown.
    for (let y = 50; y < 66; y++) {
      for (let x = 70; x < 75; x++) rgba.set([122, 112, 55, 255], (y * 160 + x) * 4);
    }
    const { sticks } = tracker.detect(rgba, 160, 120, TEST_CALIBRATION);
    expect(sticks).toHaveLength(1);
    expect(sticks[0].x).toBeCloseTo(72.5 / 160, 2);
    expect(sticks[0].y).toBeCloseTo(58 / 120, 2);
  });

  it('learns still, weak colour as background and finds the tip that touches it', () => {
    const rgba = createBackgroundFrame(160, 120);
    drawFilledCircle(rgba, 160, 120, 60, 70, 8, 95, 175, 105);
    drawFilledCircle(rgba, 160, 120, 60, 60, 3, 30, 235, 50);
    const tracker = new BlobTracker();
    for (let i = 0; i < 40; i++) tracker.detect(rgba, 160, 120, TEST_CALIBRATION);
    const { sticks } = tracker.detect(rgba, 160, 120, TEST_CALIBRATION);
    expect(sticks).toHaveLength(1);
    expect(sticks[0].y).toBeCloseTo(60.5 / 120, 2);
  });

  it('drops a large area of the same hue with weaker colour', () => {
    const rgba = createBackgroundFrame(160, 120);
    drawFilledCircle(rgba, 160, 120, 80, 70, 28, 95, 150, 100);
    drawFilledCircle(rgba, 160, 120, 40, 30, 4, 30, 235, 50);
    const { sticks } = new BlobTracker().detect(rgba, 160, 120, TEST_CALIBRATION);
    expect(sticks).toHaveLength(1);
    expect(sticks[0].x).toBeCloseTo(40.5 / 160, 2);
  });

  it('processes 160x120 frames in < 2.0 ms on average', () => {
    const width = 160;
    const height = 120;
    const rgba = createBackgroundFrame(width, height);

    drawFilledCircle(rgba, width, height, 36, 36, 5, 35, 240, 45);
    drawFilledCircle(rgba, width, height, 122, 38, 5, 35, 240, 45);
    drawFilledCircle(rgba, width, height, 82, 92, 7, 240, 35, 190);

    const tracker = new BlobTracker();

    // Warm up JIT
    for (let i = 0; i < 15; i++) {
      tracker.detect(rgba, width, height, TEST_CALIBRATION);
    }

    const iterations = 100;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      const out = tracker.detect(rgba, width, height, TEST_CALIBRATION);
      expect(out.sticks.length).toBe(2);
    }
    const elapsedMs = performance.now() - t0;
    const avgMs = elapsedMs / iterations;

    console.info(`[bench] BlobTracker 160x120 avg: ${avgMs.toFixed(3)} ms/frame`);
    expect(avgMs).toBeLessThan(2.0);
  });
});
