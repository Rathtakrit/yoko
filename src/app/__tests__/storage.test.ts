import { describe, expect, it } from 'vitest';
import { DEFAULT_KICK_CONFIG, DEFAULT_ZONES } from '../../core';
import {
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
      kick: { mode: 'shake', sensitivity: 8 },
      soundEnabled: false,
      openHihat: true,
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
      kick: DEFAULT_KICK_CONFIG,
      soundEnabled: true,
      openHihat: false,
    });

    store.setItem(
      STORAGE_KEY,
      JSON.stringify({
        calibration: { stick: { hueCenter: 'bad' } },
        zones: {
          hihat: { x: 0.95, y: 0.95, width: 0.5, height: 0.5 },
        },
        kick: { mode: 'invalid-mode', sensitivity: 99 },
      }),
    );

    const recovered = loadPersistedState(store);
    expect(recovered.calibration.stick).toBeNull();
    expect(recovered.calibration.foot).toBeNull();
    expect(recovered.zones.hihat.x).toBeCloseTo(0.5, 4);
    expect(recovered.zones.hihat.y).toBeCloseTo(0.5, 4);
    expect(recovered.zones.snare).toEqual(DEFAULT_ZONES.snare);
    expect(recovered.kick).toEqual({ mode: 'stomp', sensitivity: 10 });
    expect(recovered.soundEnabled).toBe(true);
  });
});
