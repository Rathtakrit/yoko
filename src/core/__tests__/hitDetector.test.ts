import { describe, expect, it } from 'vitest';
import { HitDetector } from '../hitDetector';
import { MarkerTrackManager } from '../stickAssociation';
import type { BlobDetectionResult, HitEvent, HitZone, ZoneId } from '../types';

const TEST_ZONES: Record<ZoneId, HitZone> = {
  hihat: { id: 'hihat', label: 'HI-HAT', x: 0.06, y: 0.14, width: 0.4, height: 0.26 },
  snare: { id: 'snare', label: 'SNARE', x: 0.54, y: 0.14, width: 0.4, height: 0.26 },
  kick: { id: 'kick', label: 'KICK', x: 0.26, y: 0.64, width: 0.48, height: 0.24 },
};

function stepTrackingAndHits(
  tracks: MarkerTrackManager,
  detector: HitDetector,
  detection: BlobDetectionResult,
  nowMs: number,
): HitEvent[] {
  const markers = tracks.update(detection, nowMs);
  return detector.process(markers, TEST_ZONES, nowMs);
}

describe('HitDetector + MarkerTrackManager', () => {
  it('registers hi-hat, snare, and kick downward strikes and prevents cooldown double-triggers', () => {
    const tracks = new MarkerTrackManager();
    const detector = new HitDetector();

    // Frame 1: stick above hi-hat, foot above kick
    let hits = stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.25, y: 0.08, area: 30, mass: 30, peak: 1, minX: 0.23, minY: 0.06, maxX: 0.27, maxY: 0.1 }],
        foot: { x: 0.5, y: 0.56, area: 40, mass: 40, peak: 1, minX: 0.48, minY: 0.54, maxX: 0.52, maxY: 0.58 },
        durationMs: 0.4,
      },
      100,
    );
    expect(hits).toHaveLength(0);

    // Frame 2 (+16ms): both strike downward into zones (vy = 0.17 / 0.016 ≈ 10.6; foot vy = 0.14 / 0.016 ≈ 8.75)
    hits = stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.25, y: 0.25, area: 30, mass: 30, peak: 1, minX: 0.23, minY: 0.23, maxX: 0.27, maxY: 0.27 }],
        foot: { x: 0.5, y: 0.7, area: 40, mass: 40, peak: 1, minX: 0.48, minY: 0.68, maxX: 0.52, maxY: 0.72 },
        durationMs: 0.4,
      },
      116,
    );
    expect(hits.map((h) => h.zone)).toEqual(['hihat', 'kick']);

    // Frame 3 (+32ms): lift slightly then strike again within cooldown -> must NOT double-trigger
    stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.25, y: 0.22, area: 30, mass: 30, peak: 1, minX: 0.23, minY: 0.2, maxX: 0.27, maxY: 0.24 }],
        foot: { x: 0.5, y: 0.68, area: 40, mass: 40, peak: 1, minX: 0.48, minY: 0.66, maxX: 0.52, maxY: 0.7 },
        durationMs: 0.4,
      },
      132,
    );
    hits = stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.25, y: 0.29, area: 30, mass: 30, peak: 1, minX: 0.23, minY: 0.27, maxX: 0.27, maxY: 0.31 }],
        foot: { x: 0.5, y: 0.74, area: 40, mass: 40, peak: 1, minX: 0.48, minY: 0.72, maxX: 0.52, maxY: 0.76 },
        durationMs: 0.4,
      },
      148,
    );
    expect(hits).toHaveLength(0);
  });

  it('ignores upward movement, wrong-role zones, and slow downward drift without re-arming', () => {
    const tracks = new MarkerTrackManager();
    const detector = new HitDetector();

    // Foot moving fast downward inside SNARE zone -> ignored (foot only hits kick)
    // Stick moving fast upward out of HI-HAT -> ignored
    stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.25, y: 0.3, area: 25, mass: 25, peak: 1, minX: 0.24, minY: 0.28, maxX: 0.26, maxY: 0.32 }],
        foot: { x: 0.74, y: 0.16, area: 35, mass: 35, peak: 1, minX: 0.72, minY: 0.14, maxX: 0.76, maxY: 0.18 },
        durationMs: 0.3,
      },
      200,
    );
    let hits = stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.25, y: 0.12, area: 25, mass: 25, peak: 1, minX: 0.24, minY: 0.1, maxX: 0.26, maxY: 0.14 }],
        foot: { x: 0.74, y: 0.34, area: 35, mass: 35, peak: 1, minX: 0.72, minY: 0.32, maxX: 0.76, maxY: 0.36 },
        durationMs: 0.3,
      },
      216,
    );
    expect(hits).toHaveLength(0);

    // Stick strikes snare once, then continues drifting down without lifting -> only 1 hit
    stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.74, y: 0.1, area: 25, mass: 25, peak: 1, minX: 0.72, minY: 0.08, maxX: 0.76, maxY: 0.12 }],
        foot: null,
        durationMs: 0.3,
      },
      300,
    );
    hits = stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.74, y: 0.2, area: 25, mass: 25, peak: 1, minX: 0.72, minY: 0.18, maxX: 0.76, maxY: 0.22 }],
        foot: null,
        durationMs: 0.3,
      },
      316,
    );
    expect(hits.map((h) => h.zone)).toEqual(['snare']);

    // Still inside snare after cooldown, moves downward again without upward rebound -> 0 hits
    hits = stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.74, y: 0.32, area: 25, mass: 25, peak: 1, minX: 0.72, minY: 0.3, maxX: 0.76, maxY: 0.34 }],
        foot: null,
        durationMs: 0.3,
      },
      450,
    );
    expect(hits).toHaveLength(0);

    // Rebounds upward inside snare, then strikes down -> 1 new hit
    stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.74, y: 0.22, area: 25, mass: 25, peak: 1, minX: 0.72, minY: 0.2, maxX: 0.76, maxY: 0.24 }],
        foot: null,
        durationMs: 0.3,
      },
      466,
    );
    hits = stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.74, y: 0.33, area: 25, mass: 25, peak: 1, minX: 0.72, minY: 0.31, maxX: 0.76, maxY: 0.35 }],
        foot: null,
        durationMs: 0.3,
      },
      482,
    );
    expect(hits.map((h) => h.zone)).toEqual(['snare']);
  });

  it('registers fast downstrokes that tunnel across a zone in a single frame', () => {
    const tracks = new MarkerTrackManager();
    const detector = new HitDetector();

    stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.74, y: 0.1, area: 25, mass: 25, peak: 1, minX: 0.73, minY: 0.09, maxX: 0.75, maxY: 0.11 }],
        foot: null,
        durationMs: 0.3,
      },
      500,
    );

    const hits = stepTrackingAndHits(
      tracks,
      detector,
      {
        sticks: [{ x: 0.74, y: 0.44, area: 25, mass: 25, peak: 1, minX: 0.73, minY: 0.43, maxX: 0.75, maxY: 0.45 }],
        foot: null,
        durationMs: 0.3,
      },
      520,
    );
    expect(hits.map((h) => h.zone)).toEqual(['snare']);
  });

  describe('strokes', () => {
    const blob = (x: number, y: number) => ({ x, y, area: 25, mass: 25, peak: 1, minX: x, minY: y, maxX: x, maxY: y });

    /** Plays one path per stick, sampled at `fps`, and returns the hits. */
    function play(paths: ((ms: number) => [number, number])[], totalMs: number, fps = 60): HitEvent[] {
      const tracks = new MarkerTrackManager();
      const detector = new HitDetector();
      const hits: HitEvent[] = [];
      for (let t = 0; t <= totalMs; t += 1000 / fps) {
        const sticks = paths.map((path) => blob(...path(t)));
        hits.push(...stepTrackingAndHits(tracks, detector, { sticks, foot: null, durationMs: 0 }, 1000 + t));
      }
      return hits;
    }

    /** Falls faster and faster from `top`, lands at `low` on every `periodMs`, and bounces back. */
    const bounce = (x: number, top: number, low: number, periodMs: number, downMs: number, shiftMs = 0) =>
      (ms: number): [number, number] => {
        const phase = (ms + periodMs - shiftMs) % periodMs;
        const left = periodMs - phase;
        if (left < downMs) return [x, top + (low - top) * (1 - left / downMs) ** 2];
        return [x, low - (low - top) * Math.min(1, phase / (periodMs - downMs))];
      };

    it('sounds shortly before the landing at 30 and at 60 frames per second', () => {
      for (const fps of [30, 60]) {
        const hits = play([bounce(0.25, 0.06, 0.27, 400, 130)], 2300, fps);
        expect(hits).toHaveLength(5);
        for (const hit of hits.slice(1)) {
          const early = 400 - ((hit.soundMs - 1000) % 400);
          expect(early).toBeGreaterThan(5);
          expect(early).toBeLessThan(45);
          expect(hit.soundMs).toBeGreaterThanOrEqual(hit.timestampMs);
        }
      }
    });

    it('plays both sticks on one drum 25 ms apart', () => {
      const hits = play([bounce(0.62, 0.06, 0.27, 500, 120), bounce(0.84, 0.06, 0.27, 500, 120, 25)], 900);
      const last = hits.filter((h) => h.timestampMs > 1200);
      expect(last.map((h) => [h.zone, h.tracker])).toEqual([['snare', 'stick-0'], ['snare', 'stick-1']]);
    });

    it('plays every stroke of a fast one-handed roll that never leaves the drum', () => {
      const hits = play([bounce(0.25, 0.2, 0.28, 90, 45)], 90 * 10 + 40, 120);
      expect(hits).toHaveLength(10);
    });

    it('stays silent when a stroke is pulled back above the drum', () => {
      const pulled = (ms: number): [number, number] => [0.25, 0.09 - 0.09 * Math.cos((ms / 300) * 2 * Math.PI) * 0.4];
      for (const fps of [24, 30, 60]) expect(play([pulled], 3000, fps)).toHaveLength(0);
    });
  });

  it('skips color kick detection when enableColorKick is false', () => {
    const tracks = new MarkerTrackManager();
    const detector = new HitDetector();

    tracks.update(
      {
        sticks: [],
        foot: { x: 0.5, y: 0.56, area: 40, mass: 40, peak: 1, minX: 0.48, minY: 0.54, maxX: 0.52, maxY: 0.58 },
        durationMs: 0.2,
      },
      100,
    );
    const markers = tracks.update(
      {
        sticks: [],
        foot: { x: 0.5, y: 0.72, area: 40, mass: 40, peak: 1, minX: 0.48, minY: 0.7, maxX: 0.52, maxY: 0.74 },
        durationMs: 0.2,
      },
      116,
    );

    expect(
      detector.process(markers, TEST_ZONES, 116, { enableColorKick: false }),
    ).toHaveLength(0);
    expect(
      detector.process(markers, TEST_ZONES, 116, { enableColorKick: true }),
    ).toHaveLength(1);
  });

  it('tracks a clean 2-bar 100 BPM rock beat (16 hi-hats, 4 snares, 4 kicks, 0 false hits)', () => {
    const tracks = new MarkerTrackManager();
    const detector = new HitDetector();

    const eighthMs = 300; // 100 BPM -> 600ms quarter, 300ms eighth
    const dtMs = 1000 / 60;
    const totalMs = 4800;

    const counts = { hihat: 0, snare: 0, kick: 0 };

    // Stroke curve: rests at topY, fast downstroke in [downStart, downEnd], then lifts back up.
    function markerY(
      tMs: number,
      periodMs: number,
      topY: number,
      bottomY: number,
      downStart: number,
      downEnd: number,
    ): number {
      const phase = (((tMs % periodMs) + periodMs) % periodMs) / periodMs;
      if (phase < downStart) return topY;
      if (phase < downEnd) {
        const u = (phase - downStart) / (downEnd - downStart);
        return topY + (bottomY - topY) * u;
      }
      const liftEnd = Math.min(0.95, downEnd + 0.3);
      if (phase < liftEnd) {
        const u = (phase - downEnd) / (liftEnd - downEnd);
        return bottomY - (bottomY - topY) * u;
      }
      return topY;
    }

    for (let t = 0; t < totalMs; t += dtMs) {
      const hihatY = markerY(t, eighthMs, 0.08, 0.28, 0.35, 0.55);
      // Snare hits on beats 2, 4, 6, 8 (shifted by 600ms)
      const snareY = markerY(t - 600, 1200, 0.08, 0.28, 0.08, 0.2);
      // Kick hits on beats 1, 3, 5, 7
      const kickY = markerY(t, 1200, 0.56, 0.78, 0.08, 0.2);

      const hits = stepTrackingAndHits(
        tracks,
        detector,
        {
          sticks: [
            { x: 0.26, y: hihatY, area: 32, mass: 32, peak: 1, minX: 0.24, minY: hihatY - 0.02, maxX: 0.28, maxY: hihatY + 0.02 },
            { x: 0.74, y: snareY, area: 32, mass: 32, peak: 1, minX: 0.72, minY: snareY - 0.02, maxX: 0.76, maxY: snareY + 0.02 },
          ],
          foot: { x: 0.5, y: kickY, area: 44, mass: 44, peak: 1, minX: 0.48, minY: kickY - 0.02, maxX: 0.52, maxY: kickY + 0.02 },
          durationMs: 0.5,
        },
        t,
      );

      for (const hit of hits) {
        counts[hit.zone]++;
      }
    }

    expect(counts).toEqual({ hihat: 16, snare: 4, kick: 4 });
  });
});
