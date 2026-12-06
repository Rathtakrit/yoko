import {
  DEFAULT_HH_PEDAL_ZONE,
  DEFAULT_HIHAT_PEDAL_CONFIG,
  DEFAULT_KICK_CONFIG,
  DEFAULT_ZONES,
  type CalibrationConfig,
  type ColorRange,
  type HiHatPedalConfig,
  type HitZone,
  type KickConfig,
  type KickMode,
  type PedalZone,
  type RectZone,
  type ZoneId,
} from '../core';

export const STORAGE_KEY = 'yoko:v1:state';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface PersistedState {
  version: 1;
  calibration: CalibrationConfig;
  zones: Record<ZoneId, HitZone>;
  hhPedalZone: PedalZone;
  kick: KickConfig;
  hhPedal: HiHatPedalConfig;
  soundEnabled: boolean;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function cloneDefaultZones(): Record<ZoneId, HitZone> {
  return {
    hihat: { ...DEFAULT_ZONES.hihat },
    snare: { ...DEFAULT_ZONES.snare },
    kick: { ...DEFAULT_ZONES.kick },
  };
}

export function cloneDefaultPedalZone(): PedalZone {
  return { ...DEFAULT_HH_PEDAL_ZONE };
}

function parseColorRange(raw: unknown): ColorRange | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (
    !isFiniteNumber(obj.hueCenter) ||
    !isFiniteNumber(obj.hueTolerance) ||
    !isFiniteNumber(obj.minSaturation) ||
    !isFiniteNumber(obj.minValue) ||
    typeof obj.sampleHex !== 'string'
  ) {
    return null;
  }

  const hueCenter = ((obj.hueCenter % 360) + 360) % 360;
  return {
    hueCenter,
    hueTolerance: clamp(obj.hueTolerance, 6, 45),
    minSaturation: clamp(obj.minSaturation, 0.05, 0.95),
    minValue: clamp(obj.minValue, 0.05, 0.95),
    sampleHex: /^#[0-9a-fA-F]{6}$/.test(obj.sampleHex) ? obj.sampleHex : '#ffffff',
  };
}

function parseZone<TId extends string>(raw: unknown, fallback: RectZone<TId>): RectZone<TId> {
  if (typeof raw !== 'object' || raw === null) return { ...fallback };
  const obj = raw as Record<string, unknown>;
  if (
    !isFiniteNumber(obj.x) ||
    !isFiniteNumber(obj.y) ||
    !isFiniteNumber(obj.width) ||
    !isFiniteNumber(obj.height)
  ) {
    return { ...fallback };
  }

  const width = clamp(obj.width, 0.14, 1);
  const height = clamp(obj.height, 0.1, 1);
  const x = clamp(obj.x, 0, 1 - width);
  const y = clamp(obj.y, 0, 1 - height);

  return {
    id: fallback.id,
    label: fallback.label,
    x,
    y,
    width,
    height,
  };
}

function parseKickMode(raw: unknown): KickMode {
  return raw === 'stomp' || raw === 'shake' || raw === 'color'
    ? raw
    : DEFAULT_KICK_CONFIG.mode;
}

function parseKickConfig(raw: unknown): KickConfig {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_KICK_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  return {
    mode: parseKickMode(obj.mode),
    sensitivity: isFiniteNumber(obj.sensitivity)
      ? Math.round(clamp(obj.sensitivity, 1, 10))
      : DEFAULT_KICK_CONFIG.sensitivity,
  };
}

function parseHiHatPedalConfig(raw: unknown): HiHatPedalConfig {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_HIHAT_PEDAL_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  return {
    enabled:
      typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_HIHAT_PEDAL_CONFIG.enabled,
    sensitivity: isFiniteNumber(obj.sensitivity)
      ? Math.round(clamp(obj.sensitivity, 1, 10))
      : DEFAULT_HIHAT_PEDAL_CONFIG.sensitivity,
  };
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadPersistedState(storage?: StorageLike | null): PersistedState {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  const defaults: PersistedState = {
    version: 1,
    calibration: { stick: null, foot: null },
    zones: cloneDefaultZones(),
    hhPedalZone: cloneDefaultPedalZone(),
    kick: { ...DEFAULT_KICK_CONFIG },
    hhPedal: { ...DEFAULT_HIHAT_PEDAL_CONFIG },
    soundEnabled: true,
  };

  if (!store) return defaults;

  let rawText: string | null = null;
  try {
    rawText = store.getItem(STORAGE_KEY);
  } catch {
    return defaults;
  }
  if (!rawText) return defaults;

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return defaults;
  }

  if (typeof parsed !== 'object' || parsed === null) return defaults;
  const obj = parsed as Record<string, unknown>;

  const rawCal =
    typeof obj.calibration === 'object' && obj.calibration !== null
      ? (obj.calibration as Record<string, unknown>)
      : {};
  const rawZones =
    typeof obj.zones === 'object' && obj.zones !== null
      ? (obj.zones as Record<string, unknown>)
      : {};

  let kickZone = parseZone(rawZones.kick, DEFAULT_ZONES.kick);
  if (
    rawZones.hhPedal === undefined &&
    obj.hhPedal === undefined &&
    obj.hhPedalZone === undefined &&
    kickZone.x === 0.26 &&
    kickZone.y === 0.64 &&
    kickZone.width === 0.48 &&
    kickZone.height === 0.24
  ) {
    kickZone = { ...DEFAULT_ZONES.kick };
  }

  return {
    version: 1,
    calibration: {
      stick: parseColorRange(rawCal.stick),
      foot: parseColorRange(rawCal.foot),
    },
    zones: {
      hihat: parseZone(rawZones.hihat, DEFAULT_ZONES.hihat),
      snare: parseZone(rawZones.snare, DEFAULT_ZONES.snare),
      kick: kickZone,
    },
    hhPedalZone: parseZone(obj.hhPedalZone, DEFAULT_HH_PEDAL_ZONE),
    kick: parseKickConfig(obj.kick),
    hhPedal: parseHiHatPedalConfig(obj.hhPedal),
    soundEnabled: typeof obj.soundEnabled === 'boolean' ? obj.soundEnabled : true,
  };
}

export function savePersistedState(
  state: PersistedState,
  storage?: StorageLike | null,
): void {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return;

  try {
    store.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}
