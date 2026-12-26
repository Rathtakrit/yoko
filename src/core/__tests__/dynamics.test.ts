import { describe, expect, it } from 'vitest';
import { StrikeDynamics } from '../dynamics';

describe('StrikeDynamics', () => {
  it('keeps soft, medium and hard strokes apart', () => {
    const dynamics = new StrikeDynamics();
    const [soft, medium, hard] = [1, 2.4, 4.6].map((v) => dynamics.level(v));
    expect(soft).toBeLessThan(0.3);
    expect(medium).toBeGreaterThan(soft + 0.2);
    expect(hard).toBe(1);
  });

  it('gives a player far from the camera the full range', () => {
    const dynamics = new StrikeDynamics();
    for (let i = 0; i < 400; i++) dynamics.level(2.6);
    expect(dynamics.level(2.6)).toBeGreaterThan(0.8);
    expect(dynamics.level(1)).toBeLessThan(0.45);
  });

  it('stays quiet through a quiet passage', () => {
    const dynamics = new StrikeDynamics();
    for (let i = 0; i < 4; i++) dynamics.level(5);
    for (let i = 0; i < 40; i++) dynamics.level(1);
    expect(dynamics.level(1)).toBeLessThan(0.3);
  });
});
