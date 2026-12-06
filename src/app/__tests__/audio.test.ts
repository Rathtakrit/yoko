import { afterEach, describe, expect, it } from 'vitest';
import { DrumAudioEngine, velocityToGain } from '../audio';

function createFakeAudioContext() {
  const stopCalls: { kind: string; when: number }[] = [];
  const rampCalls: { target: number; endTime: number }[] = [];
  const cancelCalls: number[] = [];
  const endedListeners: (() => void)[] = [];
  let oscCount = 0;

  const makeParam = (initial = 1) => ({
    value: initial,
    setValueAtTime(val: number) {
      this.value = val;
    },
    exponentialRampToValueAtTime(target: number, endTime: number) {
      rampCalls.push({ target, endTime });
    },
    cancelScheduledValues(startTime: number) {
      cancelCalls.push(startTime);
    },
  });

  const makeSource = (kind: string) => ({
    buffer: null as unknown,
    type: 'sine',
    frequency: makeParam(440),
    connect() {},
    start() {},
    stop(when = 0) {
      stopCalls.push({ kind, when });
    },
    addEventListener(event: string, cb: () => void) {
      if (event === 'ended') {
        endedListeners.push(cb);
      }
    },
  });

  class FakeAudioContext {
    state = 'running';
    currentTime = 1.0;
    sampleRate = 48000;
    destination = {};

    createDynamicsCompressor() {
      return {
        threshold: { value: 0 },
        ratio: { value: 1 },
        attack: { value: 0 },
        release: { value: 0 },
        connect() {},
      };
    }

    createGain() {
      return {
        gain: makeParam(1),
        connect() {},
      };
    }

    createBuffer(_channels: number, length: number) {
      const data = new Float32Array(length);
      return {
        getChannelData: () => data,
      };
    }

    createBufferSource() {
      return makeSource('buffer');
    }

    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: { value: 0 },
        Q: { value: 1 },
        connect() {},
      };
    }

    createOscillator() {
      oscCount++;
      return makeSource('osc');
    }
  }

  return {
    FakeAudioContext,
    stopCalls,
    rampCalls,
    cancelCalls,
    endedListeners,
    getOscCount: () => oscCount,
  };
}

describe('audio velocityToGain', () => {
  it('maps normalized hit intensity onto the [0.22, 1.0] dynamic curve', () => {
    const low = velocityToGain(0);
    const mid = velocityToGain(0.5);
    const high = velocityToGain(1);

    expect(low).toBeCloseTo(0.22, 4);
    expect(mid).toBeCloseTo(0.22 + Math.pow(0.5, 1.35) * 0.78, 4);
    expect(high).toBeCloseTo(1.0, 4);
    expect(low).toBeLessThan(mid);
    expect(mid).toBeLessThan(high);

    expect(velocityToGain(-0.4)).toBeCloseTo(0.22, 4);
    expect(velocityToGain(2.5)).toBeCloseTo(1.0, 4);
    expect(velocityToGain(Number.NaN)).toBeCloseTo(0.85, 4);
    expect(velocityToGain(Number.POSITIVE_INFINITY)).toBeCloseTo(0.85, 4);
  });
});

describe('DrumAudioEngine hi-hat openness & choke', () => {
  const originalWindow = globalThis.window;
  const originalAudioContext = globalThis.AudioContext;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.window = originalWindow;
    globalThis.AudioContext = originalAudioContext;
    globalThis.fetch = originalFetch;
  });

  it('plays closed/open hi-hat voices and chokes active nodes cleanly', () => {
    const fake = createFakeAudioContext();
    globalThis.window = {} as Window & typeof globalThis;
    globalThis.AudioContext = fake.FakeAudioContext as unknown as typeof AudioContext;
    globalThis.fetch = async () => new Response(null, { status: 404 });

    const engine = new DrumAudioEngine(true);

    // Closed hi-hat uses 95 ms decay without metallic oscillators
    engine.play('hihat', 0.8, { openness: 0 });
    expect(fake.getOscCount()).toBe(0);
    expect(fake.rampCalls.some((r) => r.endTime === 1.095 && r.target === 0.0001)).toBe(true);

    // Open hi-hat triggers choke on prior voice and layers 2 metallic oscillators
    const prevStopCount = fake.stopCalls.length;
    engine.play('hihat', 0.9, { openness: 1 });
    expect(fake.cancelCalls.length).toBe(1);
    expect(fake.getOscCount()).toBe(2);
    expect(fake.stopCalls.slice(prevStopCount).some((s) => s.when === 1.02)).toBe(true);
    expect(fake.rampCalls.some((r) => r.endTime === 1.72 && r.target === 0.0001)).toBe(true);

    // Explicit choke ramps active voice down over 18 ms and stops nodes at +20 ms
    const stopsBeforeChoke = fake.stopCalls.length;
    engine.chokeHiHat();
    expect(fake.cancelCalls.length).toBe(2);
    expect(fake.rampCalls[fake.rampCalls.length - 1]).toEqual({
      target: 0.0001,
      endTime: 1.018,
    });
    const chokeStops = fake.stopCalls.slice(stopsBeforeChoke);
    expect(chokeStops.length).toBeGreaterThanOrEqual(3);
    expect(chokeStops.every((s) => s.when === 1.02)).toBe(true);
  });
});
