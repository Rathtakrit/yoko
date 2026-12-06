import { describe, expect, it } from 'vitest';
import { KickMotionDetector } from '../kickMotion';
import { DEFAULT_ZONES, type KickConfig } from '../types';

const WIDTH = 160;
const HEIGHT = 120;

function renderThighFrame(
  edgeY: number,
  brightnessOffset = 0,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    // 3-pixel vertical transition mimics camera optics on a thigh/knee edge
    const t = Math.max(0, Math.min(1, (y - (edgeY - 1.5)) / 3));
    const luma = Math.max(
      0,
      Math.min(255, Math.round(190 - t * 150 + brightnessOffset)),
    );
    const row = y * WIDTH;
    for (let x = 0; x < WIDTH; x++) {
      // Only place the leg texture inside the middle horizontally
      const inLeg = x >= 45 && x <= 115;
      const val = inLeg ? luma : Math.max(0, Math.min(255, 45 + brightnessOffset));
      const p = (row + x) * 4;
      rgba[p] = val;
      rgba[p + 1] = val;
      rgba[p + 2] = val;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

describe('KickMotionDetector', () => {
  const stompConfig: KickConfig = { mode: 'stomp', sensitivity: 5 };
  const shakeConfig: KickConfig = { mode: 'shake', sensitivity: 5 };

  it('ignores upward leg lift and triggers once on downward stomp with cooldown', () => {
    const detector = new KickMotionDetector();

    // Baseline frame
    let sample = detector.process(
      renderThighFrame(88),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      100,
    );
    expect(sample.hit).toBeNull();

    // Upward lift (edge moves up from y=88 to y=84): negative flow, 0 hits
    sample = detector.process(
      renderThighFrame(84),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      116,
    );
    expect(sample.signedFlow).toBeLessThan(0);
    expect(sample.hit).toBeNull();

    // Downward stomp (edge moves down from y=84 to y=88): fires 1 kick hit
    sample = detector.process(
      renderThighFrame(88),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      132,
    );
    expect(sample.signedFlow).toBeGreaterThan(0);
    expect(sample.hit).not.toBeNull();
    expect(sample.hit?.zone).toBe('kick');
    expect(sample.hit?.tracker).toBe('kick-motion');

    // Immediate next frame within 150ms cooldown does not re-trigger
    sample = detector.process(
      renderThighFrame(92),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      148,
    );
    expect(sample.hit).toBeNull();
  });

  it('rejects uniform room exposure changes and stick-masked pixels', () => {
    const detector = new KickMotionDetector();

    detector.process(
      renderThighFrame(88, 0),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      100,
    );

    // Uniform +25 brightness jump with zero leg movement
    const exposureSample = detector.process(
      renderThighFrame(88, 25),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      116,
    );
    expect(exposureSample.hit).toBeNull();
    expect(exposureSample.energy).toBeLessThan(0.5);

    // Reset and mask out the moving region as stick-colored pixels
    detector.reset();
    detector.process(
      renderThighFrame(84),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      200,
    );
    const stickMask = new Uint8Array(WIDTH * HEIGHT);
    for (let y = 76; y <= 106; y++) {
      for (let x = 44; x <= 116; x++) {
        stickMask[y * WIDTH + x] = 1;
      }
    }
    const maskedSample = detector.process(
      renderThighFrame(89),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      216,
      stickMask,
    );
    expect(maskedSample.hit).toBeNull();
  });

  it('triggers on sharp motion energy in shake mode and respects cooldown', () => {
    const detector = new KickMotionDetector();

    detector.process(
      renderThighFrame(88),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      shakeConfig,
      100,
    );

    // Sudden upward or sideways jitter fires in shake mode
    const hitSample = detector.process(
      renderThighFrame(84),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      shakeConfig,
      116,
    );
    expect(hitSample.hit).not.toBeNull();
    expect(hitSample.hit?.zone).toBe('kick');

    // Immediate continuation inside 165ms cooldown stays quiet
    const suppressed = detector.process(
      renderThighFrame(88),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      shakeConfig,
      132,
    );
    expect(suppressed.hit).toBeNull();
  });

  it('processes 160x120 frames in < 0.5 ms on average', () => {
    const detector = new KickMotionDetector();
    const f1 = renderThighFrame(86);
    const f2 = renderThighFrame(88);

    for (let i = 0; i < 15; i++) {
      detector.process(
        i % 2 === 0 ? f1 : f2,
        WIDTH,
        HEIGHT,
        DEFAULT_ZONES.kick,
        stompConfig,
        i * 20,
      );
    }

    const iterations = 100;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      detector.process(
        i % 2 === 0 ? f1 : f2,
        WIDTH,
        HEIGHT,
        DEFAULT_ZONES.kick,
        stompConfig,
        1000 + i * 20,
      );
    }
    const avgMs = (performance.now() - t0) / iterations;
    console.info(`[bench] KickMotionDetector 160x120 avg: ${avgMs.toFixed(3)} ms/frame`);
    expect(avgMs).toBeLessThan(0.5);
  });

  it('normalizes flow across 30 fps and 60 fps and scales velocity to stomp strength', () => {
    // Same physical speed (60 px/sec): 1px in 16.67ms (60fps) vs 2px in 33.33ms (30fps)
    const det60 = new KickMotionDetector();
    det60.process(renderThighFrame(84), WIDTH, HEIGHT, DEFAULT_ZONES.kick, stompConfig, 100);
    const s60 = det60.process(
      renderThighFrame(85),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      100 + 1000 / 60,
    );

    const det30 = new KickMotionDetector();
    det30.process(renderThighFrame(84), WIDTH, HEIGHT, DEFAULT_ZONES.kick, stompConfig, 100);
    const s30 = det30.process(
      renderThighFrame(86),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      100 + 1000 / 30,
    );

    expect(s60.signedFlow).toBeGreaterThan(0);
    expect(s30.signedFlow).toBeGreaterThan(0);
    expect(Math.abs(s30.signedFlow - s60.signedFlow) / s60.signedFlow).toBeLessThan(0.2);
    expect(Math.abs(s30.energy - s60.energy) / s60.energy).toBeLessThan(0.2);

    // Stronger stomp produces higher normalized hit.velocity than soft stomp
    const softDet = new KickMotionDetector();
    softDet.process(renderThighFrame(85), WIDTH, HEIGHT, DEFAULT_ZONES.kick, stompConfig, 100);
    const softHit = softDet.process(
      renderThighFrame(86),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      116.67,
    );

    const hardDet = new KickMotionDetector();
    hardDet.process(renderThighFrame(84), WIDTH, HEIGHT, DEFAULT_ZONES.kick, stompConfig, 100);
    const hardHit = hardDet.process(
      renderThighFrame(89),
      WIDTH,
      HEIGHT,
      DEFAULT_ZONES.kick,
      stompConfig,
      116.67,
    );

    expect(softHit.hit).not.toBeNull();
    expect(hardHit.hit).not.toBeNull();
    expect(hardHit.hit!.velocity).toBeGreaterThan(softHit.hit!.velocity);
  });
});
