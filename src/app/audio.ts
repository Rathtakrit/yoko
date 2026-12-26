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
  private compressor: DynamicsCompressorNode | null = null;
  private buffers: Partial<Record<ZoneId, AudioBuffer>> = {};
  private loadStarted = false;
  private enabled: boolean;

  constructor(enabled = true) {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.unlock();
    }
  }

  unlock(): void {
    const Ctor = getAudioContextCtor();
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
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    if (!this.loadStarted) {
      this.loadStarted = true;
      void this.loadSamples();
    }
  }

  private async loadSamples(): Promise<void> {
    if (!this.ctx || typeof fetch !== 'function') return;
    const ctx = this.ctx;

    await Promise.all(
      ZONE_IDS.map(async (zone) => {
        try {
          const response = await fetch(SAMPLE_URLS[zone]);
          if (!response.ok) return;
          const arrayBuffer = await response.arrayBuffer();
          this.buffers[zone] = await ctx.decodeAudioData(arrayBuffer);
        } catch {
          // Keep synth fallback active if sample fetch or decode fails
        }
      }),
    );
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
