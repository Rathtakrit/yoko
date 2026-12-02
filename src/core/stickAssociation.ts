import type {
  BlobDetectionResult,
  ColorRole,
  ColorTrackerId,
  DetectedBlob,
  TrackedMarker,
} from './types';

const MAX_JUMP_DISTANCE = 0.45;
const MAX_JUMP_DIST_SQ = MAX_JUMP_DISTANCE * MAX_JUMP_DISTANCE;

function createEmptyMarker(id: ColorTrackerId, role: ColorRole): TrackedMarker {
  return {
    id,
    role,
    visible: false,
    x: 0,
    y: 0,
    prevX: null,
    prevY: null,
    vx: 0,
    vy: 0,
    area: 0,
    lastSeenMs: null,
  };
}

export function createInitialMarkers(): Record<ColorTrackerId, TrackedMarker> {
  return {
    'stick-0': createEmptyMarker('stick-0', 'stick'),
    'stick-1': createEmptyMarker('stick-1', 'stick'),
    foot: createEmptyMarker('foot', 'foot'),
  };
}

function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function assignTrack(
  prev: TrackedMarker,
  blob: DetectedBlob,
  nowMs: number,
  maxGapMs: number,
): TrackedMarker {
  const gapMs = prev.lastSeenMs !== null ? nowMs - prev.lastSeenMs : Infinity;
  const jumpedTooFar =
    prev.lastSeenMs !== null && distSq(prev.x, prev.y, blob.x, blob.y) > MAX_JUMP_DIST_SQ;

  const hasContinuity =
    prev.lastSeenMs !== null && gapMs > 0 && gapMs <= maxGapMs && !jumpedTooFar;

  const dtSec = hasContinuity ? gapMs / 1000 : 0;

  return {
    id: prev.id,
    role: prev.role,
    visible: true,
    x: blob.x,
    y: blob.y,
    prevX: hasContinuity ? prev.x : null,
    prevY: hasContinuity ? prev.y : null,
    vx: hasContinuity && dtSec > 0 ? (blob.x - prev.x) / dtSec : 0,
    vy: hasContinuity && dtSec > 0 ? (blob.y - prev.y) / dtSec : 0,
    area: blob.area,
    lastSeenMs: nowMs,
  };
}

function markLost(prev: TrackedMarker): TrackedMarker {
  return {
    ...prev,
    visible: false,
    prevX: null,
    prevY: null,
    vx: 0,
    vy: 0,
    area: 0,
  };
}

export class MarkerTrackManager {
  private tracks: Record<ColorTrackerId, TrackedMarker> = createInitialMarkers();

  reset(): void {
    this.tracks = createInitialMarkers();
  }

  update(
    detection: BlobDetectionResult,
    nowMs: number,
    maxGapMs = 120,
  ): Record<ColorTrackerId, TrackedMarker> {
    const s0 = this.tracks['stick-0'];
    const s1 = this.tracks['stick-1'];
    const blobs = detection.sticks;

    let nextS0: TrackedMarker;
    let nextS1: TrackedMarker;

    if (blobs.length >= 2) {
      const b0 = blobs[0];
      const b1 = blobs[1];
      const s0Active = s0.lastSeenMs !== null;
      const s1Active = s1.lastSeenMs !== null;

      if (s0Active && s1Active) {
        const directCost = distSq(s0.x, s0.y, b0.x, b0.y) + distSq(s1.x, s1.y, b1.x, b1.y);
        const swappedCost = distSq(s0.x, s0.y, b1.x, b1.y) + distSq(s1.x, s1.y, b0.x, b0.y);
        if (directCost <= swappedCost) {
          nextS0 = assignTrack(s0, b0, nowMs, maxGapMs);
          nextS1 = assignTrack(s1, b1, nowMs, maxGapMs);
        } else {
          nextS0 = assignTrack(s0, b1, nowMs, maxGapMs);
          nextS1 = assignTrack(s1, b0, nowMs, maxGapMs);
        }
      } else if (s0Active) {
        const d0 = distSq(s0.x, s0.y, b0.x, b0.y);
        const d1 = distSq(s0.x, s0.y, b1.x, b1.y);
        if (d0 <= d1) {
          nextS0 = assignTrack(s0, b0, nowMs, maxGapMs);
          nextS1 = assignTrack(s1, b1, nowMs, maxGapMs);
        } else {
          nextS0 = assignTrack(s0, b1, nowMs, maxGapMs);
          nextS1 = assignTrack(s1, b0, nowMs, maxGapMs);
        }
      } else if (s1Active) {
        const d0 = distSq(s1.x, s1.y, b0.x, b0.y);
        const d1 = distSq(s1.x, s1.y, b1.x, b1.y);
        if (d0 <= d1) {
          nextS1 = assignTrack(s1, b0, nowMs, maxGapMs);
          nextS0 = assignTrack(s0, b1, nowMs, maxGapMs);
        } else {
          nextS1 = assignTrack(s1, b1, nowMs, maxGapMs);
          nextS0 = assignTrack(s0, b0, nowMs, maxGapMs);
        }
      } else {
        const sorted = [b0, b1].sort((a, b) => a.x - b.x);
        nextS0 = assignTrack(s0, sorted[0], nowMs, maxGapMs);
        nextS1 = assignTrack(s1, sorted[1], nowMs, maxGapMs);
      }
    } else if (blobs.length === 1) {
      const b = blobs[0];
      const s0Active = s0.lastSeenMs !== null;
      const s1Active = s1.lastSeenMs !== null;

      if (s0Active && s1Active) {
        const d0 = distSq(s0.x, s0.y, b.x, b.y);
        const d1 = distSq(s1.x, s1.y, b.x, b.y);
        if (d0 <= d1) {
          nextS0 = assignTrack(s0, b, nowMs, maxGapMs);
          nextS1 = markLost(s1);
        } else {
          nextS0 = markLost(s0);
          nextS1 = assignTrack(s1, b, nowMs, maxGapMs);
        }
      } else if (s0Active) {
        const d0 = distSq(s0.x, s0.y, b.x, b.y);
        if (d0 > MAX_JUMP_DIST_SQ) {
          nextS0 = markLost(s0);
          nextS1 = assignTrack(s1, b, nowMs, maxGapMs);
        } else {
          nextS0 = assignTrack(s0, b, nowMs, maxGapMs);
          nextS1 = markLost(s1);
        }
      } else if (s1Active) {
        const d1 = distSq(s1.x, s1.y, b.x, b.y);
        if (d1 > MAX_JUMP_DIST_SQ) {
          nextS0 = assignTrack(s0, b, nowMs, maxGapMs);
          nextS1 = markLost(s1);
        } else {
          nextS0 = markLost(s0);
          nextS1 = assignTrack(s1, b, nowMs, maxGapMs);
        }
      } else {
        nextS0 = assignTrack(s0, b, nowMs, maxGapMs);
        nextS1 = markLost(s1);
      }
    } else {
      nextS0 = markLost(s0);
      nextS1 = markLost(s1);
    }

    const prevFoot = this.tracks.foot;
    const nextFoot = detection.foot
      ? assignTrack(prevFoot, detection.foot, nowMs, maxGapMs)
      : markLost(prevFoot);

    this.tracks = {
      'stick-0': nextS0,
      'stick-1': nextS1,
      foot: nextFoot,
    };

    return this.tracks;
  }
}
