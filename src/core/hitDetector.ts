import {
  DEFAULT_DETECTOR_CONFIG,
  type ColorTrackerId,
  type DetectorConfig,
  type HitEvent,
  type HitZone,
  type RectZone,
  type TrackedMarker,
  type ZoneId,
} from './types';

export interface HitProcessOptions {
  enableColorKick?: boolean;
  hihatOpenness?: number;
}

interface StrokeBuildupState {
  peakVy: number;
  travelY: number;
  lastDownMs: number;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function createEmptyBuildup(): StrokeBuildupState {
  return { peakVy: 0, travelY: 0, lastDownMs: -Infinity };
}

function resetBuildup(buildup: StrokeBuildupState): void {
  buildup.peakVy = 0;
  buildup.travelY = 0;
  buildup.lastDownMs = -Infinity;
}

/**
 * Maps peak downward strike velocity and stroke travel distance to normalized [0.15, 1] dynamics.
 */
export function computeStrikeVelocity(
  effectiveVy: number,
  travelY: number,
  velocityThreshold: number,
  maxVelocity: number,
  minTravelY: number,
): number {
  const speedRatio = clamp(
    (effectiveVy - velocityThreshold) / Math.max(0.05, maxVelocity - velocityThreshold),
    0,
    1,
  );
  const travelRatio = clamp(
    (travelY - minTravelY) / Math.max(0.02, minTravelY * 2.5),
    0,
    1,
  );
  return (
    Math.round(clamp(0.15 + (speedRatio * 0.78 + travelRatio * 0.22) * 0.85, 0.15, 1) * 1000) /
    1000
  );
}

export function pointInZone(x: number, y: number, zone: RectZone): boolean {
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
  zone: RectZone,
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

export class HitDetector {
  private readonly config: DetectorConfig;
  private lastZoneHitMs: Record<ZoneId, number> = {
    hihat: -Infinity,
    snare: -Infinity,
    kick: -Infinity,
  };
  private armed = new Map<string, boolean>();
  private buildup: Record<ColorTrackerId, StrokeBuildupState> = {
    'stick-0': createEmptyBuildup(),
    'stick-1': createEmptyBuildup(),
    foot: createEmptyBuildup(),
  };
  private nextHitId = 1;

  constructor(config: Partial<DetectorConfig> = {}) {
    this.config = { ...DEFAULT_DETECTOR_CONFIG, ...config };
  }

  reset(): void {
    this.lastZoneHitMs = {
      hihat: -Infinity,
      snare: -Infinity,
      kick: -Infinity,
    };
    this.armed.clear();
    for (const trackerId of TRACKER_ORDER) {
      resetBuildup(this.buildup[trackerId]);
    }
    this.nextHitId = 1;
  }

  private pairKey(trackerId: ColorTrackerId, zoneId: ZoneId): string {
    return `${trackerId}:${zoneId}`;
  }

  process(
    markers: Record<ColorTrackerId, TrackedMarker>,
    zones: Record<ZoneId, HitZone>,
    nowMs: number,
    options: HitProcessOptions = {},
  ): HitEvent[] {
    const hits: HitEvent[] = [];
    const enableColorKick = options.enableColorKick ?? true;

    for (const trackerId of TRACKER_ORDER) {
      if (trackerId === 'foot' && !enableColorKick) continue;

      const marker = markers[trackerId];
      const allowedZones = TRACKER_ZONES[trackerId];
      const isKick = trackerId === 'foot';
      const velocityThreshold = isKick
        ? this.config.kickVelocityThreshold
        : this.config.stickVelocityThreshold;
      const cooldownMs = isKick ? this.config.kickCooldownMs : this.config.stickCooldownMs;
      const rearmUpwardVy = isKick
        ? this.config.kickRearmUpwardVy
        : this.config.stickRearmUpwardVy;
      const minTravelY = isKick ? this.config.minKickTravelY : this.config.minStickTravelY;
      const maxVelocity = isKick ? this.config.kickMaxVelocity : this.config.stickMaxVelocity;

      const buildup = this.buildup[trackerId];
      if (
        !marker.visible ||
        marker.vy <= -rearmUpwardVy ||
        nowMs - buildup.lastDownMs > this.config.buildupWindowMs
      ) {
        resetBuildup(buildup);
      }
      if (marker.visible && marker.vy > 0 && marker.prevY !== null) {
        buildup.travelY += Math.max(0, marker.y - marker.prevY);
        buildup.peakVy = Math.max(buildup.peakVy, marker.vy);
        buildup.lastDownMs = nowMs;
      }

      for (const zoneId of allowedZones) {
        const zone = zones[zoneId];
        const key = this.pairKey(trackerId, zoneId);
        const isArmed = this.armed.get(key) ?? true;
        const inZone = marker.visible && pointInZone(marker.x, marker.y, zone);

        const enteredOrCrossed =
          inZone ||
          (marker.visible &&
            marker.prevX !== null &&
            marker.prevY !== null &&
            marker.vy > 0 &&
            segmentIntersectsZone(marker.prevX, marker.prevY, marker.x, marker.y, zone));

        const effectiveVy = Math.max(marker.vy, buildup.peakVy);
        let justHit = false;
        if (
          marker.visible &&
          isArmed &&
          enteredOrCrossed &&
          marker.vy > 0 &&
          effectiveVy >= velocityThreshold &&
          buildup.travelY >= minTravelY &&
          nowMs - this.lastZoneHitMs[zoneId] >= cooldownMs
        ) {
          const hit: HitEvent = {
            id: this.nextHitId++,
            zone: zoneId,
            tracker: trackerId,
            timestampMs: nowMs,
            x: marker.x,
            y: marker.y,
            vy: marker.vy,
            velocity: computeStrikeVelocity(
              effectiveVy,
              buildup.travelY,
              velocityThreshold,
              maxVelocity,
              minTravelY,
            ),
          };
          if (zoneId === 'hihat') {
            hit.openness = Math.round(clamp(options.hihatOpenness ?? 0, 0, 1) * 1000) / 1000;
          }
          hits.push(hit);
          this.lastZoneHitMs[zoneId] = nowMs;
          this.armed.set(key, false);
          resetBuildup(buildup);
          justHit = true;
        }

        if (!justHit) {
          if (!marker.visible || !inZone || marker.vy <= -rearmUpwardVy) {
            this.armed.set(key, true);
          }
        }
      }
    }

    return hits;
  }
}
