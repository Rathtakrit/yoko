import { describe, expect, it } from 'vitest';
import { HiHatPedalDetector } from '../hihatPedal';
import { DEFAULT_HH_PEDAL_ZONE, type HiHatPedalConfig } from '../types';

const WIDTH = 160;
const HEIGHT = 120;

function renderLeftThighFrame(
  edgeY: number,
  brightnessOffset = 0,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    // Smooth 3px vertical edge at edgeY (bright thigh below/above contrast)
    const t = Math.max(0, Math.min(1, (y - (edgeY - 1.5)) / 3));
    const thighLuma = Math.max(
      0,
      Math.min(255, Math.round(45 + t * 150 + brightnessOffset)),
    );
    const bgLuma = Math.max(0, Math.min(255, 45 + brightnessOffset));
    const row = y * WIDTH;
    for (let x = 0; x < WIDTH; x++) {
      // Left thigh sits horizontally across DEFAULT_HH_PEDAL_ZONE (x: 0.06..0.44 -> 9..71)
      const inThigh = x >= 12 && x <= 68;
      const val = inThigh ? thighLuma : bgLuma;
      const p = (row + x) * 4;
      rgba[p] = val;
      rgba[p + 1] = val;
      rgba[p + 2] = val;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

describe('HiHatPedalDetector', () => {
  const defaultConfig: HiHatPedalConfig = { enabled: true, sensitivity: 5 };

  it('keeps resting thigh closed with tracking active', () => {
    const detector = new HiHatPedalDetector();
    const restingFrame = renderLeftThighFrame(96);

    for (let i = 0; i < 15; i++) {
      const sample = detector.process(
        restingFrame,
        WIDTH,
        HEIGHT,
        DEFAULT_HH_PEDAL_ZONE,
        defaultConfig,
      );
      expect(sample.tracking).toBe(true);
      expect(sample.openness).toBe(0);
      expect(sample.choked).toBe(false);
      expect(sample.edgeNormY).not.toBeNull();
      expect(sample.baselineNormY).not.toBeNull();
    }
  });

  it('tracks gradual thigh lift proportionally and emits a single choke on drop', () => {
    const detector = new HiHatPedalDetector();
    const restingFrame = renderLeftThighFrame(96);

    for (let i = 0; i < 12; i++) {
      detector.process(restingFrame, WIDTH, HEIGHT, DEFAULT_HH_PEDAL_ZONE, defaultConfig);
    }

    // Partial lift (~4.5px up -> ~0.155 norm lift inside 29px zone)
    const partialFrame = renderLeftThighFrame(91.5);
    let partialOpen = 0;
    for (let i = 0; i < 10; i++) {
      const s = detector.process(
        partialFrame,
        WIDTH,
        HEIGHT,
        DEFAULT_HH_PEDAL_ZONE,
        defaultConfig,
      );
      partialOpen = s.openness;
      expect(s.choked).toBe(false);
    }
    expect(partialOpen).toBeGreaterThan(0.15);
    expect(partialOpen).toBeLessThan(0.85);

    // Full lift (~10px up -> > 0.28 fullOpenLift)
    const fullFrame = renderLeftThighFrame(86);
    let fullOpen = 0;
    for (let i = 0; i < 12; i++) {
      const s = detector.process(fullFrame, WIDTH, HEIGHT, DEFAULT_HH_PEDAL_ZONE, defaultConfig);
      fullOpen = s.openness;
    }
    expect(fullOpen).toBeGreaterThan(partialOpen);
    expect(fullOpen).toBeGreaterThanOrEqual(0.95);

    // Drop thigh back to closed -> emits choked: true exactly once
    let chokeCount = 0;
    for (let i = 0; i < 12; i++) {
      const s = detector.process(
        restingFrame,
        WIDTH,
        HEIGHT,
        DEFAULT_HH_PEDAL_ZONE,
        defaultConfig,
      );
      if (s.choked) chokeCount++;
    }
    expect(chokeCount).toBe(1);
  });

  it('rejects uniform room brightness jumps without falsely opening hi-hat', () => {
    const detector = new HiHatPedalDetector();
    const baseFrame = renderLeftThighFrame(96, 0);
    const brightFrame = renderLeftThighFrame(96, 30);

    for (let i = 0; i < 12; i++) {
      detector.process(baseFrame, WIDTH, HEIGHT, DEFAULT_HH_PEDAL_ZONE, defaultConfig);
    }

    for (let i = 0; i < 5; i++) {
      const sample = detector.process(
        brightFrame,
        WIDTH,
        HEIGHT,
        DEFAULT_HH_PEDAL_ZONE,
        defaultConfig,
      );
      expect(sample.tracking).toBe(true);
      expect(sample.openness).toBe(0);
      expect(sample.choked).toBe(false);
    }
  });

  it('ignores stick-masked pixels passing over the pedal zone', () => {
    const detector = new HiHatPedalDetector();
    const restingFrame = renderLeftThighFrame(96);

    for (let i = 0; i < 12; i++) {
      detector.process(restingFrame, WIDTH, HEIGHT, DEFAULT_HH_PEDAL_ZONE, defaultConfig);
    }

    // Paint a bright stick passing high in the pedal zone, and mark it in stickMask
    const frameWithStick = new Uint8ClampedArray(restingFrame);
    const stickMask = new Uint8Array(WIDTH * HEIGHT);
    for (let y = 78; y <= 84; y++) {
      for (let x = 14; x <= 64; x++) {
        const idx = y * WIDTH + x;
        const p = idx * 4;
        frameWithStick[p] = 40;
        frameWithStick[p + 1] = 250;
        frameWithStick[p + 2] = 60;
        stickMask[idx] = 1;
      }
    }

    for (let i = 0; i < 6; i++) {
      const sample = detector.process(
        frameWithStick,
        WIDTH,
        HEIGHT,
        DEFAULT_HH_PEDAL_ZONE,
        defaultConfig,
        stickMask,
      );
      expect(sample.openness).toBe(0);
    }
  });

  it('re-zeros baseline on calibrateClosed()', () => {
    const detector = new HiHatPedalDetector();
    const lowFrame = renderLeftThighFrame(96);
    const higherFrame = renderLeftThighFrame(86);

    for (let i = 0; i < 12; i++) {
      detector.process(lowFrame, WIDTH, HEIGHT, DEFAULT_HH_PEDAL_ZONE, defaultConfig);
    }
    for (let i = 0; i < 8; i++) {
      detector.process(higherFrame, WIDTH, HEIGHT, DEFAULT_HH_PEDAL_ZONE, defaultConfig);
    }

    detector.calibrateClosed();
    const recalibrated = detector.process(
      higherFrame,
      WIDTH,
      HEIGHT,
      DEFAULT_HH_PEDAL_ZONE,
      defaultConfig,
    );
    expect(recalibrated.tracking).toBe(true);
    expect(recalibrated.openness).toBe(0);
    expect(recalibrated.choked).toBe(false);
    expect(recalibrated.baselineNormY).toBeCloseTo(recalibrated.edgeNormY!, 5);
  });

  it('processes 160x120 frames in < 0.3 ms on average', () => {
    const detector = new HiHatPedalDetector();
    const f1 = renderLeftThighFrame(96);
    const f2 = renderLeftThighFrame(90);

    for (let i = 0; i < 20; i++) {
      detector.process(
        i % 2 === 0 ? f1 : f2,
        WIDTH,
        HEIGHT,
        DEFAULT_HH_PEDAL_ZONE,
        defaultConfig,
      );
    }

    const iterations = 200;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      detector.process(
        i % 2 === 0 ? f1 : f2,
        WIDTH,
        HEIGHT,
        DEFAULT_HH_PEDAL_ZONE,
        defaultConfig,
      );
    }
    const avgMs = (performance.now() - t0) / iterations;
    console.info(`[bench] HiHatPedalDetector 160x120 avg: ${avgMs.toFixed(3)} ms/frame`);
    expect(avgMs).toBeLessThan(0.3);
  });
});
