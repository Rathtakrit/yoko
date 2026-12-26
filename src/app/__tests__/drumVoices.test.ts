import { describe, expect, it } from 'vitest';
import { softClip, strikeGain } from '../drumVoices';

describe('strikeGain', () => {
  it('rises from a quiet but audible tap to full level', () => {
    expect(strikeGain(0)).toBeCloseTo(0.2);
    expect(strikeGain(0.3)).toBeLessThan(0.4);
    expect(strikeGain(1)).toBe(1);
    expect(strikeGain(3)).toBe(1);
  });
});

describe('softClip', () => {
  it('leaves normal levels alone and never exceeds full scale', () => {
    expect(softClip(0.5)).toBe(0.5);
    expect(softClip(-0.5)).toBe(-0.5);
    expect(softClip(4)).toBeLessThanOrEqual(1);
    expect(softClip(-1.2)).toBeGreaterThanOrEqual(-1);
    expect(softClip(1.2)).toBeGreaterThan(softClip(0.9));
  });
});
