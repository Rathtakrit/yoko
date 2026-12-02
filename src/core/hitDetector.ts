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

export class HitDetector {
  private readonly config: DetectorConfig;
  private lastZoneHitMs: Record<ZoneId, number> = {
    hihat: -Infinity,
    snare: -Infinity,
    kick: -Infinity,
  };
  private armed = new Map<string, boolean>();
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

        let justHit = false;
        if (
          marker.visible &&
          isArmed &&
          enteredOrCrossed &&
          marker.vy >= velocityThreshold &&
          nowMs - this.lastZoneHitMs[zoneId] >= cooldownMs
        ) {
          hits.push({
            id: this.nextHitId++,
            zone: zoneId,
            tracker: trackerId,
            timestampMs: nowMs,
            x: marker.x,
            y: marker.y,
            vy: marker.vy,
          });
          this.lastZoneHitMs[zoneId] = nowMs;
          this.armed.set(key, false);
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
