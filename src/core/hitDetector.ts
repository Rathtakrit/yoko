import {
  DEFAULT_DETECTOR_CONFIG,
  type ColorTrackerId,
  type DetectorConfig,
  type HitEvent,
  type HitZone,
  type TrackedMarker,
  type ZoneId,
} from './types';

export interface HitProcessOptions {
  enableColorKick?: boolean;
}

export function pointInZone(x: number, y: number, zone: HitZone): boolean {
  return (
    x >= zone.x &&
    x <= zone.x + zone.width &&
    y >= zone.y &&
    y <= zone.y + zone.height
  );
}

/**
 * Liang-Barsky slab intersection test between a segment and an axis-aligned HitZone.
 */
export function segmentIntersectsZone(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  zone: HitZone,
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const xMin = zone.x;
  const xMax = zone.x + zone.width;
  const yMin = zone.y;
  const yMax = zone.y + zone.height;

  let tMin = 0;
  let tMax = 1;

  const checks: [number, number][] = [
    [-dx, x0 - xMin],
    [dx, xMax - x0],
    [-dy, y0 - yMin],
    [dy, yMax - y0],
  ];

  for (let i = 0; i < 4; i++) {
    const p = checks[i][0];
    const q = checks[i][1];
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > tMax) return false;
        if (r > tMin) tMin = r;
      } else {
        if (r < tMin) return false;
        if (r < tMax) tMax = r;
      }
    }
  }

  return tMin <= tMax;
}

const TRACKER_ZONES: Record<ColorTrackerId, readonly ZoneId[]> = {
  'stick-0': ['hihat', 'snare'],
  'stick-1': ['hihat', 'snare'],
  foot: ['kick'],
};

const TRACKER_ORDER: readonly ColorTrackerId[] = ['stick-0', 'stick-1', 'foot'];

/** How far a tip must climb after a hit before it can strike again, in stage heights. */
const REARM_RISE = 0.015;
/** Where strokes usually land in a zone, as a share of its height, until the player shows otherwise. */
const USUAL_DEPTH = 0.5;
const DEPTH_RATE = 0.3;
const MAX_FRAME_MS = 50;
/**
 * A tip still above the zone may play this much ahead, if it is speeding up. Pulled-back strokes slow
 * down before they turn, and looking further ahead starts to play them.
 */
const MAX_AHEAD_MS = 10;
const SPEEDING_UP = 1.2;

/** One stick's or foot's current stroke. */
class Stroke {
  armed = true;
  lastHitMs = -Infinity;
  /** Lowest point since the last hit, and the zone that hit was in. */
  lowestY = 0;
  zone: ZoneId | null = null;
  /** Fastest downward speed of this stroke. */
  peakVy = 0;
  /** A zone the tip is falling through without having played it yet. */
  waiting: ZoneId | null = null;
  lastVy = 0;
  readonly depth = new Map<ZoneId, number>();

  endDownstroke(): void {
    this.peakVy = 0;
    this.waiting = null;
  }

  rearm(zones: Record<ZoneId, HitZone>): void {
    if (!this.armed && this.zone) {
      const { y, height } = zones[this.zone];
      const landed = Math.min(1.2, Math.max(0.1, (this.lowestY - y) / height));
      const usual = this.depth.get(this.zone) ?? USUAL_DEPTH;
      this.depth.set(this.zone, usual + (landed - usual) * DEPTH_RATE);
    }
    this.armed = true;
  }
}

/**
 * Plays a drum when a falling tip is about to land in its zone. Waiting for the landing itself would
 * add a camera frame of delay, and playing on entry makes deep and shallow strokes sound uneven. So
 * the landing time is predicted from the tip's speed and the depth at which this player usually
 * lands, and the sound is timed to start `leadMs` before it.
 */
export class HitDetector {
  private readonly config: DetectorConfig;
  private strokes = new Map<ColorTrackerId, Stroke>();
  private lastFrameMs: number | null = null;
  private frameMs = 1000 / 60;
  private nextHitId = 1;

  constructor(config: Partial<DetectorConfig> = {}) {
    this.config = { ...DEFAULT_DETECTOR_CONFIG, ...config };
  }

  reset(): void {
    this.strokes.clear();
    this.lastFrameMs = null;
    this.nextHitId = 1;
  }

  process(
    markers: Record<ColorTrackerId, TrackedMarker>,
    zones: Record<ZoneId, HitZone>,
    nowMs: number,
    options: HitProcessOptions = {},
  ): HitEvent[] {
    const hits: HitEvent[] = [];
    if (this.lastFrameMs !== null) {
      const gap = Math.min(MAX_FRAME_MS, nowMs - this.lastFrameMs);
      this.frameMs += (gap - this.frameMs) * 0.2;
    }
    this.lastFrameMs = nowMs;

    for (const id of TRACKER_ORDER) {
      if (id === 'foot' && !(options.enableColorKick ?? true)) continue;
      const hit = this.follow(id, markers[id], zones, nowMs);
      if (hit) hits.push(hit);
    }
    return hits;
  }

  private follow(
    id: ColorTrackerId,
    marker: TrackedMarker,
    zones: Record<ZoneId, HitZone>,
    nowMs: number,
  ): HitEvent | null {
    let stroke = this.strokes.get(id);
    if (!stroke) this.strokes.set(id, (stroke = new Stroke()));

    if (!marker.visible) {
      if (!marker.predicted) {
        stroke.endDownstroke();
        stroke.armed = true;
      }
      return null;
    }

    const isKick = id === 'foot';
    const minVy = isKick ? this.config.kickVelocityThreshold : this.config.stickVelocityThreshold;
    const cooldownMs = isKick ? this.config.kickCooldownMs : this.config.stickCooldownMs;
    const { vy } = marker;

    if (!stroke.armed) {
      stroke.lowestY = Math.max(stroke.lowestY, marker.y);
      if (marker.y < stroke.lowestY - REARM_RISE) stroke.rearm(zones);
    }

    if (marker.prevY === null || vy < minVy) {
      // The stroke ended higher than usual, so it landed just now.
      const landed = marker.prevY !== null && stroke.armed ? stroke.waiting : null;
      const { peakVy } = stroke;
      stroke.lastVy = vy;
      if (vy <= 0) stroke.endDownstroke();
      return landed ? this.hit(stroke, id, landed, marker, peakVy, nowMs, nowMs) : null;
    }

    // The measured speed is the average since the last frame, so carry the trend half a frame on.
    const beforeVy = Math.max(0, stroke.lastVy);
    const speed = vy + (beforeVy > 0 ? Math.max(0, vy - beforeVy) * 0.5 : 0);
    stroke.lastVy = vy;
    stroke.peakVy = Math.max(stroke.peakVy, vy);
    if (!stroke.armed || nowMs - stroke.lastHitMs < cooldownMs) return null;

    for (const zoneId of TRACKER_ZONES[id]) {
      const zone = zones[zoneId];
      const entered =
        pointInZone(marker.x, marker.y, zone) ||
        segmentIntersectsZone(marker.prevX!, marker.prevY, marker.x, marker.y, zone);
      const untilY = (y: number) => (Math.max(0, y - marker.y) * 1000) / speed;
      const entryMs = entered ? 0 : untilY(zone.y);
      if (!entered) {
        const above = marker.y < zone.y && marker.x >= zone.x && marker.x <= zone.x + zone.width;
        if (!above || entryMs > MAX_AHEAD_MS || vy < beforeVy * SPEEDING_UP) continue;
      }
      const landingMs = untilY(zone.y + zone.height * (stroke.depth.get(zoneId) ?? USUAL_DEPTH));
      const delayMs = Math.max(entryMs, landingMs - this.config.leadMs);
      if (delayMs > this.frameMs) {
        // The next frame will know better.
        if (entered) stroke.waiting = zoneId;
        return null;
      }
      // Falling tips keep speeding up, so judge the strike by its speed at the landing.
      const gained = (vy - beforeVy) * Math.min(1.5, 0.5 + landingMs / this.frameMs);
      return this.hit(stroke, id, zoneId, marker, Math.max(stroke.peakVy, vy + gained), nowMs, nowMs + delayMs);
    }
    return null;
  }

  private hit(
    stroke: Stroke,
    tracker: ColorTrackerId,
    zone: ZoneId,
    marker: TrackedMarker,
    vy: number,
    timestampMs: number,
    soundMs: number,
  ): HitEvent {
    stroke.armed = false;
    stroke.lastHitMs = timestampMs;
    stroke.lowestY = marker.y;
    stroke.zone = zone;
    stroke.waiting = null;
    return { id: this.nextHitId++, zone, tracker, timestampMs, soundMs, x: marker.x, y: marker.y, vy };
  }
}
