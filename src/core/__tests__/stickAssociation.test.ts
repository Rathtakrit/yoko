import { describe, expect, it } from 'vitest';
import { MarkerTrackManager } from '../stickAssociation';
import type { ColorTrackerId, DetectedBlob, TrackedMarker } from '../types';

const FRAME_MS = 1000 / 60;

function tip(x: number, y: number, mass = 25, peak = 1): DetectedBlob {
  return { x, y, area: mass, mass, peak, minX: x - 0.02, minY: y - 0.02, maxX: x + 0.02, maxY: y + 0.02 };
}

class Player {
  readonly tracks = new MarkerTrackManager();
  private nowMs = 1000;

  frame(...sticks: DetectedBlob[]): Record<ColorTrackerId, TrackedMarker> {
    this.nowMs += FRAME_MS;
    sticks.sort((a, b) => b.mass - a.mass);
    return this.tracks.update({ sticks, foot: null, durationMs: 0 }, this.nowMs);
  }
}

describe('MarkerTrackManager', () => {
  it('calls the left tip stick-0, whichever stick appears first', () => {
    const together = new Player().frame(tip(0.8, 0.3), tip(0.2, 0.3));
    expect(together['stick-0'].x).toBe(0.2);
    expect(together['stick-1'].x).toBe(0.8);

    const player = new Player();
    player.frame(tip(0.8, 0.3));
    const joined = player.frame(tip(0.8, 0.3), tip(0.2, 0.3));
    expect(joined['stick-0'].x).toBe(0.2);
    expect(joined['stick-1'].x).toBe(0.8);
  });

  it('keeps identity when the sticks cross', () => {
    const player = new Player();
    let markers = player.frame(tip(0.3, 0.3), tip(0.7, 0.34));
    for (let i = 1; i <= 20; i++) markers = player.frame(tip(0.3 + i * 0.02, 0.3), tip(0.7 - i * 0.02, 0.34));
    expect(markers['stick-0'].x).toBeCloseTo(0.7);
    expect(markers['stick-1'].x).toBeCloseTo(0.3);
  });

  it('carries a tip through a short gap, then admits it is gone', () => {
    const player = new Player();
    for (let i = 0; i < 5; i++) player.frame(tip(0.3, 0.2 + i * 0.03), tip(0.7, 0.3));
    const missed = player.frame(tip(0.7, 0.3))['stick-0'];
    expect(missed).toMatchObject({ visible: false, predicted: true });
    expect(missed.y).toBeGreaterThan(0.33);
    expect(missed.y).toBeLessThan(0.36);

    let later = missed;
    for (let i = 0; i < 6; i++) later = player.frame(tip(0.7, 0.3))['stick-0'];
    expect(later).toMatchObject({ visible: false, predicted: false });
  });

  it('does not jump to a same-coloured poster when a tip disappears', () => {
    const player = new Player();
    for (let i = 0; i < 10; i++) player.frame(tip(0.3, 0.3), tip(0.7, 0.3), tip(0.4, 0.3, 24));
    for (let i = 0; i < 40; i++) {
      const markers = player.frame(tip(0.7, 0.3), tip(0.4, 0.3, 24));
      expect(markers['stick-0'].visible).toBe(false);
    }
    expect(player.frame(tip(0.3, 0.25), tip(0.7, 0.3), tip(0.4, 0.3, 24))['stick-0'].x).toBe(0.3);
  });

  it('moves a stick off a still object once the real tip plays', () => {
    const player = new Player();
    const poster = tip(0.1, 0.5, 26);
    for (let i = 0; i < 60; i++) player.frame(poster, tip(0.7, 0.3));
    let markers = player.frame(poster, tip(0.7, 0.3));
    expect(markers['stick-0'].x).toBe(0.1);
    for (let i = 0; i < 12; i++) markers = player.frame(poster, tip(0.7, 0.3), tip(0.35, 0.2 + i * 0.02));
    expect(markers['stick-0'].x).toBe(0.35);
    expect(markers['stick-1'].x).toBe(0.7);
  });
});
