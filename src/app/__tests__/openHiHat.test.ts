import { describe, expect, it } from 'vitest';
import { ringOpen } from '../openHiHat';

const RATE = 48000;

/** A click and a short hiss that fades 15 dB in 100 ms, like the recorded hi-hat. */
function closedHiHat(): Float32Array {
  let seed = 7;
  return Float32Array.from({ length: 0.42 * RATE }, (_, i) => {
    seed = (seed * 48271) % 2147483647;
    const noise = (seed / 2147483647) * 2 - 1;
    const t = i / RATE;
    return noise * (0.3 * Math.exp(-t / 0.002) + 0.17 * Math.exp(-t / 0.058));
  });
}

const closed = closedHiHat();

function level(data: Float32Array, atMs: number, forMs = 20): number {
  const part = data.subarray((atMs / 1000) * RATE, ((atMs + forMs) / 1000) * RATE);
  return 20 * Math.log10(Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length));
}

describe('ringOpen', () => {
  const open = ringOpen(closed, RATE);

  it('keeps the attack of the closed hi-hat', () => {
    expect(Math.abs(level(open, 0, 5) - level(closed, 0, 5))).toBeLessThan(1);
  });

  it('rings on after the closed hi-hat has died away, and fades to silence', () => {
    expect(level(open, 250)).toBeGreaterThan(level(closed, 250) + 15);
    expect(level(open, 600)).toBeGreaterThan(-45);
    expect(level(open, 1270)).toBeLessThan(-55);
  });

  it('fades smoothly, without pulsing', () => {
    for (let ms = 40; ms < 1000; ms += 20) {
      expect(level(open, ms + 20)).toBeLessThan(level(open, ms) + 2);
    }
  });
});
