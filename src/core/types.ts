export type ZoneId = 'hihat' | 'snare' | 'kick';

export type ColorRole = 'stick' | 'foot';

export type ColorTrackerId = 'stick-0' | 'stick-1' | 'foot';

export type TrackerId = ColorTrackerId | 'kick-motion';

export type KickMode = 'stomp' | 'shake' | 'color';

export interface KickConfig {
  mode: KickMode;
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

export interface HitZone {
  id: ZoneId;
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

export interface DetectedBlob {
  /** Normalized centroid X [0, 1]. */
  x: number;
  /** Normalized centroid Y [0, 1]. */
  y: number;
  /** Pixel count in scan buffer. */
  area: number;
  /**
   * Tape colour added up over the blob, in fully taped pixels. A blurred streak covers more pixels
   * with less colour each, so a tip keeps about the same mass at any speed.
   */
  mass: number;
  /** Strongest share of the calibrated tape colour in the blob, near 1 for a sharp tip. */
  peak: number;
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
  /** The tip was seen in this frame. */
  visible: boolean;
  /** The tip was missed for a moment, so `x` and `y` continue its last movement. */
  predicted: boolean;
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
  /** When the drum should sound, on the same clock. Never before `timestampMs`. */
  soundMs: number;
  x: number;
  y: number;
  vy: number;
}

export interface DetectorConfig {
  stickVelocityThreshold: number;
  kickVelocityThreshold: number;
  stickCooldownMs: number;
  kickCooldownMs: number;
  /** How long before the predicted landing the drum sounds, to make up for camera delay. */
  leadMs: number;
  maxTrackGapMs: number;
}

export const DEFAULT_KICK_CONFIG: KickConfig = {
  mode: 'stomp',
  sensitivity: 5,
};

export const DEFAULT_ZONES: Record<ZoneId, HitZone> = {
  hihat: {
    id: 'hihat',
    label: 'HI-HAT',
    x: 0.08,
    y: 0.4,
    width: 0.3,
    height: 0.2,
  },
  snare: {
    id: 'snare',
    label: 'SNARE',
    x: 0.4,
    y: 0.48,
    width: 0.32,
    height: 0.18,
  },
  kick: {
    id: 'kick',
    label: 'KICK',
    x: 0.56,
    y: 0.7,
    width: 0.22,
    height: 0.18,
  },
};

export const DEFAULT_DETECTOR_CONFIG: DetectorConfig = {
  stickVelocityThreshold: 0.8,
  kickVelocityThreshold: 0.45,
  stickCooldownMs: 45,
  kickCooldownMs: 120,
  leadMs: 35,
  maxTrackGapMs: 120,
};
