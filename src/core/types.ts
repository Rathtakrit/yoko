export type ZoneId = 'hihat' | 'snare' | 'kick';

export type PedalZoneId = 'hhPedal';

export type StageZoneId = ZoneId | PedalZoneId;

export type ColorRole = 'stick' | 'foot';

export type ColorTrackerId = 'stick-0' | 'stick-1' | 'foot';

export type TrackerId = ColorTrackerId | 'kick-motion';

export type KickMode = 'stomp' | 'shake' | 'color';

export interface KickConfig {
  mode: KickMode;
  /** Integer 1 to 10. */
  sensitivity: number;
}

export interface HiHatPedalConfig {
  enabled: boolean;
  /** Integer 1 to 10. */
  sensitivity: number;
}

export interface HsvColor {
  /** Hue in degrees [0, 360). */
  h: number;
  /** Saturation in [0, 1]. */
  s: number;
  /** Value (brightness) in [0, 1]. */
  v: number;
}

export interface ColorRange {
  hueCenter: number;
  hueTolerance: number;
  minSaturation: number;
  minValue: number;
  sampleHex: string;
}

export interface CalibrationConfig {
  stick: ColorRange | null;
  foot: ColorRange | null;
}

export interface RectZone<TId extends string = string> {
  id: TId;
  label: string;
  /** Normalized left edge [0, 1]. */
  x: number;
  /** Normalized top edge [0, 1]. */
  y: number;
  /** Normalized width (0, 1]. */
  width: number;
  /** Normalized height (0, 1]. */
  height: number;
}

export type HitZone = RectZone<ZoneId>;
export type PedalZone = RectZone<PedalZoneId>;
export type StageZone = RectZone<StageZoneId>;

export interface DetectedBlob {
  /** Normalized centroid X [0, 1]. */
  x: number;
  /** Normalized centroid Y [0, 1]. */
  y: number;
  /** Pixel count in scan buffer. */
  area: number;
  /** Normalized bounding box [0, 1]. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface BlobDetectionResult {
  sticks: DetectedBlob[];
  foot: DetectedBlob | null;
  durationMs: number;
}

export interface TrackedMarker {
  id: ColorTrackerId;
  role: ColorRole;
  visible: boolean;
  x: number;
  y: number;
  prevX: number | null;
  prevY: number | null;
  /** Horizontal velocity in normalized screen-widths per second. */
  vx: number;
  /** Vertical velocity in normalized screen-heights per second (+ = downward). */
  vy: number;
  area: number;
  lastSeenMs: number | null;
}

export interface HitEvent {
  id: number;
  zone: ZoneId;
  tracker: TrackerId;
  timestampMs: number;
  x: number;
  y: number;
  vy: number;
  /** Normalized strike velocity [0, 1]. */
  velocity: number;
  /** Normalized hi-hat pedal openness [0, 1] when zone === 'hihat'. */
  openness?: number;
}

export interface DetectorConfig {
  stickVelocityThreshold: number;
  kickVelocityThreshold: number;
  stickCooldownMs: number;
  kickCooldownMs: number;
  stickRearmUpwardVy: number;
  kickRearmUpwardVy: number;
  maxTrackGapMs: number;
  minStickTravelY: number;
  minKickTravelY: number;
  buildupWindowMs: number;
  stickMaxVelocity: number;
  kickMaxVelocity: number;
}

export const DEFAULT_KICK_CONFIG: KickConfig = {
  mode: 'stomp',
  sensitivity: 5,
};

export const DEFAULT_HIHAT_PEDAL_CONFIG: HiHatPedalConfig = {
  enabled: true,
  sensitivity: 5,
};

export const DEFAULT_HH_PEDAL_ZONE: PedalZone = {
  id: 'hhPedal',
  label: 'HH PEDAL',
  x: 0.06,
  y: 0.64,
  width: 0.38,
  height: 0.24,
};

export const DEFAULT_ZONES: Record<ZoneId, HitZone> = {
  hihat: {
    id: 'hihat',
    label: 'HI-HAT',
    x: 0.06,
    y: 0.14,
    width: 0.4,
    height: 0.26,
  },
  snare: {
    id: 'snare',
    label: 'SNARE',
    x: 0.54,
    y: 0.14,
    width: 0.4,
    height: 0.26,
  },
  kick: {
    id: 'kick',
    label: 'KICK',
    x: 0.5,
    y: 0.64,
    width: 0.44,
    height: 0.24,
  },
};

export const DEFAULT_DETECTOR_CONFIG: DetectorConfig = {
  stickVelocityThreshold: 0.9,
  kickVelocityThreshold: 0.45,
  stickCooldownMs: 100,
  kickCooldownMs: 120,
  stickRearmUpwardVy: 0.25,
  kickRearmUpwardVy: 0.15,
  maxTrackGapMs: 120,
  minStickTravelY: 0.035,
  minKickTravelY: 0.028,
  buildupWindowMs: 90,
  stickMaxVelocity: 4.5,
  kickMaxVelocity: 2.6,
};
