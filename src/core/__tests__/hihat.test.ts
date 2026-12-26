import { describe, expect, it } from 'vitest';
import { strikesOpenHiHat } from '../hihat';
import { DEFAULT_ZONES } from '../types';

describe('strikesOpenHiHat', () => {
  it('opens on the side away from the snare', () => {
    expect(strikesOpenHiHat(0.1, DEFAULT_ZONES)).toBe(true);
    expect(strikesOpenHiHat(0.23, DEFAULT_ZONES)).toBe(false);
    expect(strikesOpenHiHat(0.36, DEFAULT_ZONES)).toBe(false);
  });

  it('swaps sides for a left-handed kit', () => {
    const { hihat, snare, kick } = DEFAULT_ZONES;
    const zones = { hihat: { ...hihat, x: 0.6 }, snare: { ...snare, x: 0.2 }, kick };
    expect(strikesOpenHiHat(0.88, zones)).toBe(true);
    expect(strikesOpenHiHat(0.62, zones)).toBe(false);
  });
});
