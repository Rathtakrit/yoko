import { describe, expect, it } from 'vitest';
import { DEFAULT_HH_PEDAL_ZONE, DEFAULT_ZONES } from '../../core';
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

  it('hits and transforms hhPedal alongside the 3 hit zones', () => {
    const width = 400;
    const height = 600;
    const allZones = { ...DEFAULT_ZONES, hhPedal: DEFAULT_HH_PEDAL_ZONE };
    const p = DEFAULT_HH_PEDAL_ZONE;

    const cornerHit = hitTestZoneHandle(
      (p.x + p.width) * width - 2,
      (p.y + p.height) * height - 2,
      width,
      height,
      allZones,
    );
    expect(cornerHit).toEqual({ zoneId: 'hhPedal', mode: 'se' });

    const bodyHit = hitTestZoneHandle(
      (p.x + p.width * 0.5) * width,
      (p.y + p.height * 0.5) * height,
      width,
      height,
      allZones,
    );
    expect(bodyHit).toEqual({ zoneId: 'hhPedal', mode: 'move' });

    const resized = applyZoneDrag(p, 'se', -0.05, -0.04);
    expect(resized.id).toBe('hhPedal');
    expect(resized.width).toBeCloseTo(p.width - 0.05, 4);
    expect(resized.height).toBeCloseTo(p.height - 0.04, 4);

    const moved = applyZoneDrag(p, 'move', -0.2, 0.2);
    expect(moved.x).toBe(0);
    expect(moved.y).toBeCloseTo(1 - p.height, 4);
  });
});
