import { describe, expect, it } from 'vitest';
import { velocityToGain } from '../audio';

describe('audio velocityToGain', () => {
  it('maps normalized hit intensity into [0.55, 1.0]', () => {
    expect(velocityToGain(0)).toBeCloseTo(0.55, 4);
    expect(velocityToGain(1)).toBeCloseTo(1.0, 4);
    expect(velocityToGain(2.5)).toBeCloseTo(1.0, 4);
    expect(velocityToGain(-0.4)).toBeCloseTo(0.55, 4);
    expect(velocityToGain(Number.NaN)).toBeCloseTo(0.85, 4);
  });
});
