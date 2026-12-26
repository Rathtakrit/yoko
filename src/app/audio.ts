import type { ZoneId } from '../core';
import { SampleBank } from './sampleBank';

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
  private readonly samples = new SampleBank();
  private enabled: boolean;

  constructor(enabled = true) {
    this.enabled = enabled;
    void this.samples.load();
    window.addEventListener('online', () => void this.samples.load());
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) this.unlock();
  }

  /**
   * Starts the audio output, or restarts it after a phone call or a locked screen. Browsers only
   * allow this during a tap or key press, so it runs on every one of them.
   */
  unlock(): void {
    if (!this.enabled) return;
    if (!this.ctx) {
      const Ctor = getAudioContextCtor();
      if (!Ctor) return;
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 4;
      comp.attack.value = 0.002;
      comp.release.value = 0.08;
      comp.connect(this.ctx.destination);
      this.compressor = comp;
    }
    // Safari reports `interrupted` as well as `suspended`.
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  /** Plays a drum, `delayMs` from now if the hit was predicted ahead of its landing. */
  play(zone: ZoneId, intensity = 0.85, delayMs = 0): void {
    this.unlock();
    if (!this.enabled || !this.ctx || !this.compressor) return;

    const startAt = this.ctx.currentTime + Math.max(0, delayMs) / 1000;
    const gainLevel = velocityToGain(intensity);
    const buffer = this.samples.get(zone);
    if (!buffer) {
      playSynthFallback(this.ctx, this.compressor, zone, gainLevel, startAt);
      return;
    }
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    source.buffer = buffer;
    gain.gain.value = gainLevel;
    source.connect(gain);
    gain.connect(this.compressor);
    source.start(startAt);
  }
}
