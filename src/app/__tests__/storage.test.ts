import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HH_PEDAL_ZONE,
  DEFAULT_HIHAT_PEDAL_CONFIG,
  DEFAULT_KICK_CONFIG,
  DEFAULT_ZONES,
} from '../../core';
import {
  cloneDefaultPedalZone,
  cloneDefaultZones,
  loadPersistedState,
  savePersistedState,
  STORAGE_KEY,
  type PersistedState,
  type StorageLike,
} from '../storage';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('app storage', () => {
  it('round-trips calibration, kick settings, sound flag, and custom zones cleanly', () => {
    const store = createMemoryStorage();
    const state: PersistedState = {
      version: 1,
      calibration: {
        stick: {
          hueCenter: 122,
          hueTolerance: 20,
          minSaturation: 0.4,
          minValue: 0.3,
          sampleHex: '#33ee44',
        },
        foot: {
          hueCenter: 320,
          hueTolerance: 16,
          minSaturation: 0.42,
          minValue: 0.28,
          sampleHex: '#ee22aa',
        },
      },
      zones: {
        ...cloneDefaultZones(),
        kick: { id: 'kick', label: 'KICK', x: 0.2, y: 0.65, width: 0.6, height: 0.25 },
      },
      hhPedalZone: {
        ...cloneDefaultPedalZone(),
        x: 0.08,
        y: 0.62,
        width: 0.34,
        height: 0.22,
      },
      kick: { mode: 'shake', sensitivity: 8 },
      hhPedal: { enabled: false, sensitivity: 7 },
      soundEnabled: false,
    };

    savePersistedState(state, store);
    expect(loadPersistedState(store)).toEqual(state);
  });

  it('recovers gracefully from corrupt JSON or partial/out-of-bounds payloads', () => {
    const store = createMemoryStorage();
    store.setItem(STORAGE_KEY, '{not valid json');
    expect(loadPersistedState(store)).toEqual({
      version: 1,
      calibration: { stick: null, foot: null },
      zones: DEFAULT_ZONES,
      hhPedalZone: DEFAULT_HH_PEDAL_ZONE,
      kick: DEFAULT_KICK_CONFIG,
      hhPedal: DEFAULT_HIHAT_PEDAL_CONFIG,
      soundEnabled: true,
    });

    store.setItem(
      STORAGE_KEY,
      JSON.stringify({
        calibration: { stick: { hueCenter: 'bad' } },
        zones: {
          hihat: { x: 0.95, y: 0.95, width: 0.5, height: 0.5 },
        },
        hhPedalZone: { x: 0.9, y: 0.95, width: 0.02, height: 0.02 },
        kick: { mode: 'invalid-mode', sensitivity: 99 },
        hhPedal: { enabled: 'not-bool', sensitivity: -5 },
      }),
    );

    const recovered = loadPersistedState(store);
    expect(recovered.calibration.stick).toBeNull();
    expect(recovered.calibration.foot).toBeNull();
    expect(recovered.zones.hihat.x).toBeCloseTo(0.5, 4);
    expect(recovered.zones.hihat.y).toBeCloseTo(0.5, 4);
    expect(recovered.zones.snare).toEqual(DEFAULT_ZONES.snare);
    expect(recovered.hhPedalZone.width).toBeCloseTo(0.14, 4);
    expect(recovered.hhPedalZone.height).toBeCloseTo(0.1, 4);
    expect(recovered.hhPedalZone.x).toBeCloseTo(0.86, 4);
    expect(recovered.hhPedalZone.y).toBeCloseTo(0.9, 4);
    expect(recovered.kick).toEqual({ mode: 'stomp', sensitivity: 10 });
    expect(recovered.hhPedal).toEqual({ enabled: true, sensitivity: 1 });
    expect(recovered.soundEnabled).toBe(true);
  });

  it('migrates old v1 default kick bounds while preserving user-customized kick bounds', () => {
    const store = createMemoryStorage();
    store.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        calibration: { stick: null, foot: null },
        zones: {
          hihat: DEFAULT_ZONES.hihat,
          snare: DEFAULT_ZONES.snare,
          kick: { id: 'kick', label: 'KICK', x: 0.26, y: 0.64, width: 0.48, height: 0.24 },
        },
        kick: { mode: 'stomp', sensitivity: 5 },
        soundEnabled: true,
      }),
    );

    const migrated = loadPersistedState(store);
    expect(migrated.zones.kick).toEqual(DEFAULT_ZONES.kick);
    expect(migrated.hhPedalZone).toEqual(DEFAULT_HH_PEDAL_ZONE);
    expect(migrated.hhPedal).toEqual(DEFAULT_HIHAT_PEDAL_CONFIG);

    store.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        calibration: { stick: null, foot: null },
        zones: {
          hihat: DEFAULT_ZONES.hihat,
          snare: DEFAULT_ZONES.snare,
          kick: { id: 'kick', label: 'KICK', x: 0.3, y: 0.64, width: 0.45, height: 0.24 },
        },
        kick: { mode: 'stomp', sensitivity: 6 },
        soundEnabled: true,
      }),
    );

    const preserved = loadPersistedState(store);
    expect(preserved.zones.kick).toEqual({
      id: 'kick',
      label: 'KICK',
      x: 0.3,
      y: 0.64,
      width: 0.45,
      height: 0.24,
    });
  });
});
