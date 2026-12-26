import { describe, expect, it, vi } from 'vitest';
import { DrumAudioEngine, velocityToGain, type DrumAudioDeps } from '../audio';

class FakeEventTarget {
  private listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) {
      listener(new Event(type));
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

interface FakeSource {
  buffer: AudioBuffer | null;
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

function createFakeAudioEnv(options?: {
  initialState?: AudioContextState | 'interrupted';
  resumeImpl?: () => Promise<void>;
  offlineDecodeImpl?: (buf: ArrayBuffer) => Promise<AudioBuffer>;
  audioDecodeImpl?: (buf: ArrayBuffer) => Promise<AudioBuffer>;
  hasOffline?: boolean;
}) {
  const win = new FakeEventTarget();
  const docTarget = new FakeEventTarget();
  let visibilityState: DocumentVisibilityState = 'visible';
  const doc = {
    addEventListener: (t: string, l: EventListener) => docTarget.addEventListener(t, l),
    removeEventListener: (t: string, l: EventListener) => docTarget.removeEventListener(t, l),
    dispatch: (t: string) => docTarget.dispatch(t),
    get visibilityState() {
      return visibilityState;
    },
    setVisibilityState(next: DocumentVisibilityState) {
      visibilityState = next;
    },
  };

  let clock = 0;
  let nextTimerId = 1;
  const timers = new Map<number, { cb: () => void; at: number }>();

  const setTimeoutFn = (cb: () => void, ms: number) => {
    const id = nextTimerId++;
    timers.set(id, { cb, at: clock + ms });
    return id as unknown as ReturnType<typeof setTimeout>;
  };
  const clearTimeoutFn = (id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  };
  const advanceTime = async (ms: number) => {
    clock += ms;
    const due = [...timers.entries()]
      .filter(([, t]) => t.at <= clock)
      .sort((a, b) => a[1].at - b[1].at);
    for (const [id, entry] of due) {
      if (timers.has(id)) {
        timers.delete(id);
        entry.cb();
      }
    }
    await flushMicrotasks();
  };

  const sources: FakeSource[] = [];
  const offlineDecodeCalls: number[] = [];
  const audioDecodeCalls: number[] = [];
  const resumeSpy = vi.fn<() => Promise<void>>();
  let ctxInstance: FakeAudioContext | null = null;
  let offlineInstances = 0;

  class FakeAudioContext {
    state: AudioContextState | 'interrupted' = options?.initialState ?? 'running';
    sampleRate = 48000;
    currentTime = 0;
    destination = {};
    private events = new FakeEventTarget();

    constructor() {
      ctxInstance = this;
    }

    addEventListener(type: string, listener: EventListener): void {
      this.events.addEventListener(type, listener);
    }

    removeEventListener(type: string, listener: EventListener): void {
      this.events.removeEventListener(type, listener);
    }

    emitStateChange(next: AudioContextState | 'interrupted'): void {
      this.state = next;
      this.events.dispatch('statechange');
    }

    createDynamicsCompressor() {
      return {
        threshold: { value: 0 },
        ratio: { value: 0 },
        attack: { value: 0 },
        release: { value: 0 },
        connect: vi.fn(),
      };
    }

    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      };
    }

    createOscillator() {
      return {
        type: 'sine',
        frequency: {
          value: 0,
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
    }

    createBiquadFilter() {
      return {
        type: 'highpass',
        frequency: { value: 0 },
        connect: vi.fn(),
      };
    }

    createBuffer(_ch: number, length: number, sampleRate: number): AudioBuffer {
      const data = new Float32Array(length);
      return {
        length,
        sampleRate,
        duration: length / sampleRate,
        numberOfChannels: 1,
        getChannelData: () => data,
      } as unknown as AudioBuffer;
    }

    createBufferSource(): FakeSource {
      const src: FakeSource = {
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      sources.push(src);
      return src;
    }

    resume(): Promise<void> {
      resumeSpy();
      if (options?.resumeImpl) return options.resumeImpl();
      this.state = 'running';
      return Promise.resolve();
    }

    async decodeAudioData(buf: ArrayBuffer): Promise<AudioBuffer> {
      audioDecodeCalls.push(buf.byteLength);
      if (options?.audioDecodeImpl) return options.audioDecodeImpl(buf);
      return { tag: 'decoded-audio', length: 1234 } as unknown as AudioBuffer;
    }
  }

  class FakeOfflineAudioContext {
    constructor() {
      offlineInstances += 1;
    }

    async decodeAudioData(buf: ArrayBuffer): Promise<AudioBuffer> {
      offlineDecodeCalls.push(buf.byteLength);
      if (options?.offlineDecodeImpl) return options.offlineDecodeImpl(buf);
      return { tag: 'decoded-offline', length: 4321 } as unknown as AudioBuffer;
    }
  }

  const fetchMock = vi.fn<typeof fetch>();

  const deps: DrumAudioDeps = {
    fetch: fetchMock,
    AudioContextCtor: FakeAudioContext as unknown as typeof AudioContext,
    OfflineAudioContextCtor:
      options?.hasOffline === false
        ? null
        : (FakeOfflineAudioContext as unknown as typeof OfflineAudioContext),
    win: win as unknown as Window,
    doc: doc as unknown as Document,
    now: () => clock,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
  };

  return {
    deps,
    win,
    doc,
    fetchMock,
    sources,
    offlineDecodeCalls,
    audioDecodeCalls,
    resumeSpy,
    timers,
    advanceTime,
    getCtx: () => ctxInstance,
    getOfflineInstances: () => offlineInstances,
  };
}

function okWavResponse(byteLength = 8): Response {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => new ArrayBuffer(byteLength),
  } as Response;
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

describe('audio velocityToGain', () => {
  it('maps normalized hit intensity into [0.55, 1.0]', () => {
    expect(velocityToGain(0)).toBeCloseTo(0.55, 4);
    expect(velocityToGain(1)).toBeCloseTo(1.0, 4);
    expect(velocityToGain(2.5)).toBeCloseTo(1.0, 4);
    expect(velocityToGain(-0.4)).toBeCloseTo(0.55, 4);
    expect(velocityToGain(Number.NaN)).toBeCloseTo(0.85, 4);
  });
});

describe('DrumAudioEngine preload and OfflineAudioContext decode', () => {
  it('fetches with low priority and decodes via OfflineAudioContext before unlock so first hit plays real sample', async () => {
    const env = createFakeAudioEnv();
    env.fetchMock.mockImplementation(async () => okWavResponse(16));

    const engine = new DrumAudioEngine(true, env.deps);
    await flushMicrotasks();

    expect(env.fetchMock).toHaveBeenCalledTimes(3);
    for (const call of env.fetchMock.mock.calls) {
      expect((call[1] as RequestInit & { priority?: string })?.priority).toBe('low');
    }
    expect(env.getCtx()).toBeNull();
    expect(env.getOfflineInstances()).toBe(1);
    expect(env.offlineDecodeCalls).toHaveLength(3);

    engine.play('hihat');
    expect(env.sources).toHaveLength(1);
    expect((env.sources[0].buffer as unknown as { tag?: string })?.tag).toBe('decoded-offline');
    expect(env.sources[0].start).toHaveBeenCalledWith(0);
    engine.dispose();
  });

  it('preserves fetched bytes and decodes on real AudioContext when OfflineAudioContext is unavailable', async () => {
    const env = createFakeAudioEnv({ hasOffline: false });
    env.fetchMock.mockImplementation(async () => okWavResponse(24));

    const engine = new DrumAudioEngine(true, env.deps);
    await flushMicrotasks();

    expect(env.fetchMock).toHaveBeenCalledTimes(3);
    expect(env.audioDecodeCalls).toHaveLength(0);

    engine.unlock();
    await flushMicrotasks();

    expect(env.fetchMock).toHaveBeenCalledTimes(3);
    expect(env.audioDecodeCalls).toHaveLength(3);

    engine.play('snare');
    expect((env.sources[0].buffer as unknown as { tag?: string })?.tag).toBe('decoded-audio');
    engine.dispose();
  });

  it('preserves raw bytes and decodes on real AudioContext if OfflineAudioContext decodeAudioData throws', async () => {
    const env = createFakeAudioEnv({
      offlineDecodeImpl: async () => {
        throw new Error('offline decode unsupported');
      },
    });
    env.fetchMock.mockImplementation(async () => okWavResponse(32));

    const engine = new DrumAudioEngine(true, env.deps);
    await flushMicrotasks();

    expect(env.fetchMock).toHaveBeenCalledTimes(3);
    expect(env.audioDecodeCalls).toHaveLength(0);

    engine.unlock();
    await flushMicrotasks();

    expect(env.fetchMock).toHaveBeenCalledTimes(3);
    expect(env.audioDecodeCalls).toHaveLength(3);

    engine.play('kick');
    expect((env.sources[0].buffer as unknown as { tag?: string })?.tag).toBe('decoded-audio');
    engine.dispose();
  });
});

describe('DrumAudioEngine retry behavior', () => {
  it('retries failed fetches with exponential backoff and succeeds automatically', async () => {
    const env = createFakeAudioEnv();
    let hihatCalls = 0;
    env.fetchMock.mockImplementation(async (url) => {
      if (String(url).includes('hihat')) {
        hihatCalls += 1;
        if (hihatCalls <= 2) {
          throw new Error('network down');
        }
      }
      return okWavResponse(12);
    });

    const engine = new DrumAudioEngine(true, {
      ...env.deps,
      baseRetryDelayMs: 1000,
      maxRetryDelayMs: 8000,
      maxAutoRetries: 3,
    });
    await flushMicrotasks();

    expect(hihatCalls).toBe(1);
    expect(env.offlineDecodeCalls).toHaveLength(2);

    await env.advanceTime(999);
    expect(hihatCalls).toBe(1);
    await env.advanceTime(1);
    expect(hihatCalls).toBe(2);

    await env.advanceTime(1999);
    expect(hihatCalls).toBe(2);
    await env.advanceTime(1);
    expect(hihatCalls).toBe(3);
    expect(env.offlineDecodeCalls).toHaveLength(3);

    engine.play('hihat');
    expect((env.sources[0].buffer as unknown as { tag?: string })?.tag).toBe('decoded-offline');
    engine.dispose();
  });

  it('retries immediately on online event and on play() after backoff once auto-retries are exhausted', async () => {
    const env = createFakeAudioEnv();
    let fail = true;
    env.fetchMock.mockImplementation(async () => {
      if (fail) return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) } as Response;
      return okWavResponse(10);
    });

    const engine = new DrumAudioEngine(true, {
      ...env.deps,
      baseRetryDelayMs: 1000,
      maxRetryDelayMs: 4000,
      maxAutoRetries: 1,
    });
    await flushMicrotasks();
    expect(env.fetchMock).toHaveBeenCalledTimes(3);

    // First and only automatic retry fails
    await env.advanceTime(1000);
    expect(env.fetchMock).toHaveBeenCalledTimes(6);
    expect(env.timers.size).toBe(0);

    // Network recovers, play() before backoff ends does not storm, after backoff retries
    fail = false;
    engine.play('hihat');
    await flushMicrotasks();
    expect(env.fetchMock).toHaveBeenCalledTimes(6);

    await env.advanceTime(2000);
    engine.play('hihat');
    await flushMicrotasks();
    expect(env.fetchMock).toHaveBeenCalledTimes(9);
    expect(env.audioDecodeCalls).toHaveLength(3);
    engine.dispose();

    // Online event bypasses backoff immediately
    const env2 = createFakeAudioEnv();
    let fail2 = true;
    env2.fetchMock.mockImplementation(async () => {
      if (fail2) throw new Error('offline');
      return okWavResponse(10);
    });
    const engine2 = new DrumAudioEngine(true, {
      ...env2.deps,
      baseRetryDelayMs: 5000,
      maxAutoRetries: 1,
    });
    await flushMicrotasks();
    expect(env2.fetchMock).toHaveBeenCalledTimes(3);

    fail2 = false;
    env2.win.dispatch('online');
    await flushMicrotasks();
    expect(env2.fetchMock).toHaveBeenCalledTimes(6);
    expect(env2.offlineDecodeCalls).toHaveLength(3);
    engine2.dispose();
  });
});

describe('DrumAudioEngine context resume lifecycle', () => {
  it('resumes interrupted and suspended contexts across unlock, visibilitychange, pageshow, focus, and statechange', async () => {
    const env = createFakeAudioEnv({ initialState: 'interrupted' });
    env.fetchMock.mockImplementation(async () => okWavResponse(8));

    const engine = new DrumAudioEngine(true, env.deps);
    await flushMicrotasks();

    engine.unlock();
    await flushMicrotasks();
    expect(env.resumeSpy).toHaveBeenCalledTimes(1);
    expect(env.getCtx()?.state).toBe('running');

    // Simulated phone call interruption while visible
    env.getCtx()?.emitStateChange('interrupted');
    await flushMicrotasks();
    expect(env.resumeSpy).toHaveBeenCalledTimes(2);

    // Background tab suspend should not call resume until visible
    env.doc.setVisibilityState('hidden');
    env.getCtx()?.emitStateChange('suspended');
    await flushMicrotasks();
    expect(env.resumeSpy).toHaveBeenCalledTimes(2);

    env.doc.setVisibilityState('visible');
    env.doc.dispatch('visibilitychange');
    await flushMicrotasks();
    expect(env.resumeSpy).toHaveBeenCalledTimes(3);

    // pageshow and focus also trigger resume when suspended/interrupted
    env.getCtx()!.state = 'suspended';
    env.win.dispatch('pageshow');
    await flushMicrotasks();
    expect(env.resumeSpy).toHaveBeenCalledTimes(4);

    env.getCtx()!.state = 'interrupted';
    env.win.dispatch('focus');
    await flushMicrotasks();
    expect(env.resumeSpy).toHaveBeenCalledTimes(5);

    engine.dispose();
  });

  it('arms gesture listeners when non-gesture resume rejects and cleans them up on dispose', async () => {
    let rejectResume = true;
    const env = createFakeAudioEnv({
      initialState: 'interrupted',
      resumeImpl: async () => {
        if (rejectResume) throw new Error('needs user gesture');
        env.getCtx()!.state = 'running';
      },
    });
    env.fetchMock.mockImplementation(async () => okWavResponse(8));

    const engine = new DrumAudioEngine(true, env.deps);
    await flushMicrotasks();

    engine.unlock();
    await flushMicrotasks();
    expect(env.resumeSpy).toHaveBeenCalledTimes(1);
    expect(env.win.listenerCount('pointerdown')).toBe(1);
    expect(env.win.listenerCount('touchstart')).toBe(1);
    expect(env.win.listenerCount('keydown')).toBe(1);

    rejectResume = false;
    env.win.dispatch('pointerdown');
    await flushMicrotasks();
    expect(env.resumeSpy).toHaveBeenCalledTimes(2);
    expect(env.getCtx()?.state).toBe('running');
    expect(env.win.listenerCount('pointerdown')).toBe(0);

    engine.dispose();
    expect(env.win.listenerCount('online')).toBe(0);
    expect(env.win.listenerCount('pageshow')).toBe(0);
    expect(env.win.listenerCount('focus')).toBe(0);
  });
});
