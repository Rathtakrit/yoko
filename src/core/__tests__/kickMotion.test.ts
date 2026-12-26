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

  /** Plays leg positions given as [time, edge row], sampled at `fps`, and counts the kicks. */
  function play(fps: number, path: readonly [number, number][], detector = new KickMotionDetector(), startMs = 1000): number {
    let kicks = 0;
    for (let ms = 0; ms <= path[path.length - 1][0]; ms += 1000 / fps) {
      const next = path.findIndex(([at]) => at > ms);
      const [fromMs, from] = path[Math.max(0, next - 1)];
      const [toMs, to] = path[next < 0 ? path.length - 1 : next];
      const edge = toMs > fromMs ? from + ((to - from) * (ms - fromMs)) / (toMs - fromMs) : to;
      if (detector.process(renderThighFrame(edge), WIDTH, HEIGHT, DEFAULT_ZONES.kick, stompConfig, startMs + ms).hit) kicks++;
    }
    return kicks;
  }

  it.each([30, 60, 120])('plays one kick per stomp at %i fps, not on the lift', (fps) => {
    expect(play(fps, [[0, 88], [200, 88], [350, 84], [500, 84]])).toBe(0);
    expect(play(fps, [[0, 88], [200, 88], [350, 84], [430, 88], [800, 88]])).toBe(1);
  });

  it.each([30, 60, 120])('hears a light tap but not a leg being lowered at %i fps', (fps) => {
    expect(play(fps, [[0, 86], [200, 86], [350, 84], [390, 86], [800, 86]])).toBe(1);
    expect(play(fps, [[0, 88], [200, 88], [350, 84], [650, 88], [900, 88]])).toBe(0);
  });

  it('hears a big stomp that jumps several rows between frames', () => {
    expect(play(30, [[0, 85], [200, 85], [260, 95], [600, 95]])).toBe(1);
  });

  it('plays quick double kicks', () => {
    expect(play(60, [[0, 88], [200, 84], [260, 88], [330, 84], [390, 88], [700, 88]])).toBe(2);
  });

  it('hears stomps after the camera paused and came back faster', () => {
    const detector = new KickMotionDetector();
    const stomp: [number, number][] = [[0, 84], [60, 84], [140, 88], [600, 88]];
    [30, 60, 120, 30, 120, 60, 120].forEach((fps, i) => {
      expect(play(fps, stomp, detector, 1000 + i * 1000)).toBe(1);
    });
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

    // What appears where a stick just was says nothing about the leg
    const uncovered = detector.process(renderThighFrame(93), WIDTH, HEIGHT, DEFAULT_ZONES.kick, stompConfig, 249);
    expect(uncovered.hit).toBeNull();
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
});
