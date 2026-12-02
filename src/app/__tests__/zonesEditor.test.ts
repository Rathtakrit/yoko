import { describe, expect, it } from 'vitest';
import { DEFAULT_ZONES } from '../../core';
import { applyZoneDrag, hitTestZoneHandle } from '../zonesEditor';

describe('zonesEditor geometry', () => {
  it('prioritizes corner handles over interior moves and detects interiors', () => {
    const width = 400;
    const height = 600;
    const h = DEFAULT_ZONES.hihat;

    const cornerHit = hitTestZoneHandle(
      h.x * width + 4,
      h.y * height + 4,
      width,
      height,
      DEFAULT_ZONES,
    );
    expect(cornerHit).toEqual({ zoneId: 'hihat', mode: 'nw' });

    const bodyHit = hitTestZoneHandle(
      (h.x + h.width * 0.5) * width,
      (h.y + h.height * 0.5) * height,
      width,
      height,
      DEFAULT_ZONES,
    );
    expect(bodyHit).toEqual({ zoneId: 'hihat', mode: 'move' });

    expect(hitTestZoneHandle(2, 2, width, height, DEFAULT_ZONES)).toBeNull();
  });

  it('clamps move and resize operations to stage bounds and minimum sizes', () => {
    const snare = DEFAULT_ZONES.snare;

    const movedFar = applyZoneDrag(snare, 'move', 0.9, -0.9);
    expect(movedFar.x).toBeCloseTo(1 - snare.width, 4);
    expect(movedFar.y).toBe(0);

    const shrunk = applyZoneDrag(snare, 'nw', 0.9, 0.9);
    expect(shrunk.width).toBeCloseTo(0.14, 4);
    expect(shrunk.height).toBeCloseTo(0.1, 4);
    expect(shrunk.x + shrunk.width).toBeCloseTo(snare.x + snare.width, 4);
    expect(shrunk.y + shrunk.height).toBeCloseTo(snare.y + snare.height, 4);
  });
});
