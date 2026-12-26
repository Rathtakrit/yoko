import type { ZoneId } from '../core';

const SAMPLE_URLS: Record<ZoneId, string> = {
  hihat: './sounds/hihat.wav',
  snare: './sounds/snare.wav',
  kick: './sounds/kick.wav',
};

const ZONE_IDS: readonly ZoneId[] = ['hihat', 'snare', 'kick'];

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function velocityToGain(intensity: number): number {
  if (!Number.isFinite(intensity)) return 0.85;
  return clamp(0.55 + clamp(intensity, 0, 1) * 0.45, 0.55, 1.0);
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { webkitAudioContext?: typeof AudioContext };
  return typeof AudioContext !== 'undefined'
    ? AudioContext
    : (win.webkitAudioContext ?? null);
}

function getOfflineAudioContextCtor(): typeof OfflineAudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { webkitOfflineAudioContext?: typeof OfflineAudioContext };
  return typeof OfflineAudioContext !== 'undefined'
    ? OfflineAudioContext
    : (win.webkitOfflineAudioContext ?? null);
}

function needsResume(ctx: AudioContext): boolean {
  const state = ctx.state as AudioContextState | 'interrupted';
  return state === 'suspended' || state === 'interrupted';
}

export interface DrumAudioDeps {
  fetch?: typeof fetch;
  AudioContextCtor?: typeof AudioContext | null;
  OfflineAudioContextCtor?: typeof OfflineAudioContext | null;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  doc?: (Pick<Document, 'addEventListener' | 'removeEventListener'> & {
    readonly visibilityState: DocumentVisibilityState;
  }) | null;
  now?: () => number;
  setTimeout?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (id: ReturnType<typeof setTimeout>) => void;
  autoPreload?: boolean;
  baseRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  maxAutoRetries?: number;
}

function playSynthFallback(
  ctx: AudioContext,
  output: AudioNode,
  zone: ZoneId,
  gainLevel: number,
  now: number,
): void {
  const gain = ctx.createGain();
  gain.connect(output);

  if (zone === 'kick') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
    gain.gain.setValueAtTime(gainLevel, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 0.19);
    return;
  }

  const duration = zone === 'snare' ? 0.13 : 0.055;
  const sampleCount = Math.floor(ctx.sampleRate * duration);
  const noiseBuffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    data[i] = Math.random() * 2 - 1;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = zone === 'snare' ? 900 : 5200;

  gain.gain.setValueAtTime(gainLevel * (zone === 'snare' ? 0.7 : 0.45), now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  noise.connect(filter);
  filter.connect(gain);
  noise.start(now);

  if (zone === 'snare') {
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(185, now);
    body.frequency.exponentialRampToValueAtTime(115, now + 0.06);
    bodyGain.gain.setValueAtTime(gainLevel * 0.45, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    body.connect(bodyGain);
    bodyGain.connect(output);
    body.start(now);
    body.stop(now + 0.09);
  }
}

export class DrumAudioEngine {
  private ctx: AudioContext | null = null;
  private offlineCtx: OfflineAudioContext | null = null;
  private offlineDecodeFailed = false;
  private compressor: DynamicsCompressorNode | null = null;
  private buffers: Partial<Record<ZoneId, AudioBuffer>> = {};
  private rawBytes: Partial<Record<ZoneId, ArrayBuffer>> = {};
  private inFlight: Partial<Record<ZoneId, Promise<void>>> = {};
  private retryAttempts: Partial<Record<ZoneId, number>> = {};
  private retryAfterMs: Partial<Record<ZoneId, number>> = {};
  private autoRetryCount: Partial<Record<ZoneId, number>> = {};
  private retryEligibleForTimer: Partial<Record<ZoneId, boolean>> = {};
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private resumePromise: Promise<void> | null = null;
  private gestureResumeArmed = false;
  private disposed = false;
  private enabled: boolean;

  private readonly fetchFn: typeof fetch | null;
  private readonly AudioContextCtor: typeof AudioContext | null;
  private readonly OfflineAudioContextCtor: typeof OfflineAudioContext | null;
  private readonly win: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  private readonly doc:
    | (Pick<Document, 'addEventListener' | 'removeEventListener'> & {
        readonly visibilityState: DocumentVisibilityState;
      })
    | null;
  private readonly now: () => number;
  private readonly setTimeoutFn: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (id: ReturnType<typeof setTimeout>) => void;
  private readonly baseRetryDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly maxAutoRetries: number;

  private readonly handleOnline = (): void => {
    if (this.disposed || !this.enabled) return;
    for (const zone of ZONE_IDS) {
      if (!this.buffers[zone]) {
        this.retryAfterMs[zone] = 0;
        this.autoRetryCount[zone] = 0;
        this.retryEligibleForTimer[zone] = false;
      }
    }
    this.clearRetryTimer();
    this.loadMissingSamples(true);
  };

  private readonly handleVisibilityChange = (): void => {
    if (this.disposed || !this.enabled) return;
    if (this.doc?.visibilityState !== 'visible') return;
    this.resumeIfNeeded();
    this.loadMissingSamples(false);
  };

  private readonly handleResumeTrigger = (): void => {
    if (this.disposed || !this.enabled) return;
    this.resumeIfNeeded();
  };

  private readonly handleStateChange = (): void => {
    if (this.disposed || !this.enabled || !this.ctx) return;
    if (needsResume(this.ctx)) {
      if (!this.doc || this.doc.visibilityState === 'visible') {
        this.resumeIfNeeded();
      } else {
        this.armGestureResume();
      }
    } else {
      this.disarmGestureResume();
    }
  };

  private readonly handleGestureResume = (): void => {
    this.disarmGestureResume();
    if (this.disposed || !this.enabled || !this.ctx) return;
    if (needsResume(this.ctx)) {
      this.resumeIfNeeded();
    }
  };

  constructor(enabled = true, deps: DrumAudioDeps = {}) {
    this.enabled = enabled;
    this.fetchFn =
      deps.fetch !== undefined
        ? deps.fetch
        : typeof fetch === 'function'
          ? fetch.bind(globalThis)
          : null;
    this.AudioContextCtor =
      deps.AudioContextCtor !== undefined ? deps.AudioContextCtor : getAudioContextCtor();
    this.OfflineAudioContextCtor =
      deps.OfflineAudioContextCtor !== undefined
        ? deps.OfflineAudioContextCtor
        : getOfflineAudioContextCtor();
    this.win =
      deps.win !== undefined ? deps.win : typeof window !== 'undefined' ? window : null;
    this.doc =
      deps.doc !== undefined ? deps.doc : typeof document !== 'undefined' ? document : null;
    this.now = deps.now ?? (() => Date.now());
    this.setTimeoutFn = deps.setTimeout ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimeoutFn = deps.clearTimeout ?? ((id) => clearTimeout(id));
    this.baseRetryDelayMs = deps.baseRetryDelayMs ?? 1000;
    this.maxRetryDelayMs = deps.maxRetryDelayMs ?? 15000;
    this.maxAutoRetries = deps.maxAutoRetries ?? 3;

    if (this.win) {
      this.win.addEventListener('online', this.handleOnline);
      this.win.addEventListener('pageshow', this.handleResumeTrigger);
      this.win.addEventListener('focus', this.handleResumeTrigger);
    }
    if (this.doc) {
      this.doc.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    if (this.enabled && (deps.autoPreload ?? true)) {
      this.preload();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.unlock();
      this.preload();
    }
  }

  preload(): void {
    if (this.disposed || !this.enabled) return;
    this.loadMissingSamples(false);
  }

  unlock(): void {
    if (this.disposed) return;
    const Ctor = this.AudioContextCtor;
    if (!Ctor) return;

    if (!this.ctx) {
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 4;
      comp.attack.value = 0.002;
      comp.release.value = 0.08;
      comp.connect(this.ctx.destination);
      this.compressor = comp;
      this.ctx.addEventListener?.('statechange', this.handleStateChange);
    }

    this.resumeIfNeeded();
    this.loadMissingSamples(false);
  }

  dispose(): void {
    this.disposed = true;
    this.clearRetryTimer();
    this.disarmGestureResume();
    if (this.win) {
      this.win.removeEventListener('online', this.handleOnline);
      this.win.removeEventListener('pageshow', this.handleResumeTrigger);
      this.win.removeEventListener('focus', this.handleResumeTrigger);
    }
    if (this.doc) {
      this.doc.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.ctx?.removeEventListener?.('statechange', this.handleStateChange);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      this.clearTimeoutFn(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private armGestureResume(): void {
    if (this.disposed || !this.win || this.gestureResumeArmed) return;
    this.gestureResumeArmed = true;
    const opts = { capture: true } as AddEventListenerOptions;
    this.win.addEventListener('pointerdown', this.handleGestureResume, opts);
    this.win.addEventListener('touchstart', this.handleGestureResume, opts);
    this.win.addEventListener('keydown', this.handleGestureResume, opts);
  }

  private disarmGestureResume(): void {
    if (!this.win || !this.gestureResumeArmed) return;
    this.gestureResumeArmed = false;
    const opts = { capture: true } as EventListenerOptions;
    this.win.removeEventListener('pointerdown', this.handleGestureResume, opts);
    this.win.removeEventListener('touchstart', this.handleGestureResume, opts);
    this.win.removeEventListener('keydown', this.handleGestureResume, opts);
  }

  private resumeIfNeeded(): void {
    if (this.disposed || !this.enabled || !this.ctx || !needsResume(this.ctx)) return;
    if (this.resumePromise) return;

    const ctx = this.ctx;
    try {
      this.resumePromise = Promise.resolve(ctx.resume())
        .catch(() => {})
        .finally(() => {
          this.resumePromise = null;
          if (!this.disposed && this.ctx === ctx && needsResume(ctx)) {
            this.armGestureResume();
          } else {
            this.disarmGestureResume();
          }
        });
    } catch {
      this.resumePromise = null;
      this.armGestureResume();
    }
  }

  private canDecodeNow(): boolean {
    return Boolean(this.ctx || (!this.offlineDecodeFailed && this.OfflineAudioContextCtor));
  }

  private getDecoderContext(): BaseAudioContext | null {
    if (this.ctx) return this.ctx;
    if (this.offlineDecodeFailed || !this.OfflineAudioContextCtor) return null;
    if (!this.offlineCtx) {
      try {
        this.offlineCtx = new this.OfflineAudioContextCtor(1, 1, 48000);
      } catch {
        this.offlineDecodeFailed = true;
        return null;
      }
    }
    return this.offlineCtx;
  }

  private loadMissingSamples(force: boolean): void {
    if (this.disposed || !this.fetchFn) return;
    const now = this.now();

    for (const zone of ZONE_IDS) {
      if (this.buffers[zone] || this.inFlight[zone]) continue;
      const readyToDecodeExisting = Boolean(this.rawBytes[zone] && this.canDecodeNow());
      if (!force && !readyToDecodeExisting && now < (this.retryAfterMs[zone] ?? 0)) {
        continue;
      }
      this.inFlight[zone] = this.loadZone(zone);
    }
  }

  private scheduleRetryTimer(): void {
    if (this.disposed) return;
    this.clearRetryTimer();
    const now = this.now();
    let soonest = Infinity;

    for (const zone of ZONE_IDS) {
      if (this.buffers[zone] || this.inFlight[zone] || !this.retryEligibleForTimer[zone]) continue;
      const due = this.retryAfterMs[zone] ?? 0;
      if (due < soonest) soonest = due;
    }

    if (!Number.isFinite(soonest)) return;
    const delay = Math.max(0, soonest - now);
    this.retryTimer = this.setTimeoutFn(() => {
      this.retryTimer = null;
      if (this.disposed || !this.enabled) return;
      const fireNow = this.now();
      for (const zone of ZONE_IDS) {
        if (this.retryEligibleForTimer[zone] && (this.retryAfterMs[zone] ?? 0) <= fireNow) {
          this.retryEligibleForTimer[zone] = false;
        }
      }
      this.loadMissingSamples(false);
    }, delay);
  }

  private async loadZone(zone: ZoneId): Promise<void> {
    if (!this.fetchFn) return;
    let usingOffline = false;
    let shouldScheduleRetry = false;
    try {
      if (!this.rawBytes[zone]) {
        const init = { priority: 'low' } as RequestInit & { priority?: 'low' };
        const response = await this.fetchFn(SAMPLE_URLS[zone], init);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        this.rawBytes[zone] = await response.arrayBuffer();
      }

      const decoder = this.getDecoderContext();
      if (!decoder) {
        // Defer decode until unlock() creates a real AudioContext; keep rawBytes.
        return;
      }

      usingOffline = decoder !== this.ctx;
      const bytes = this.rawBytes[zone]!;
      let decoded: AudioBuffer;
      try {
        decoded = await decoder.decodeAudioData(bytes.slice(0));
      } catch (decodeErr) {
        if (usingOffline) {
          // Keep rawBytes intact for decode on real AudioContext in unlock().
          this.offlineCtx = null;
          this.offlineDecodeFailed = true;
          return;
        }
        throw decodeErr;
      }

      this.buffers[zone] = decoded;
      delete this.rawBytes[zone];
      this.retryAttempts[zone] = 0;
      this.retryAfterMs[zone] = 0;
      this.autoRetryCount[zone] = 0;
      this.retryEligibleForTimer[zone] = false;

      if (ZONE_IDS.every((z) => Boolean(this.buffers[z]))) {
        this.offlineCtx = null;
      }
    } catch {
      const attempts = (this.retryAttempts[zone] ?? 0) + 1;
      this.retryAttempts[zone] = attempts;
      const delay = Math.min(this.maxRetryDelayMs, this.baseRetryDelayMs * 2 ** (attempts - 1));
      this.retryAfterMs[zone] = this.now() + delay;

      const autoCount = this.autoRetryCount[zone] ?? 0;
      if (autoCount < this.maxAutoRetries) {
        this.autoRetryCount[zone] = autoCount + 1;
        this.retryEligibleForTimer[zone] = true;
        shouldScheduleRetry = true;
      }
    } finally {
      delete this.inFlight[zone];
      if (shouldScheduleRetry) {
        this.scheduleRetryTimer();
      }
    }
  }

  /** Plays a drum, `delayMs` from now if the hit was predicted ahead of its landing. */
  play(zone: ZoneId, intensity = 0.85, delayMs = 0): void {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || !this.compressor) return;

    const startAt = this.ctx.currentTime + Math.max(0, delayMs) / 1000;
    const gainLevel = velocityToGain(intensity);
    const buffer = this.buffers[zone];

    if (buffer) {
      const source = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      source.buffer = buffer;
      gain.gain.value = gainLevel;
      source.connect(gain);
      gain.connect(this.compressor);
      source.start(startAt);
      return;
    }

    playSynthFallback(this.ctx, this.compressor, zone, gainLevel, startAt);
  }
}
