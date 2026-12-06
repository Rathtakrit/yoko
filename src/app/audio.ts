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
  return clamp(0.22 + Math.pow(clamp(intensity, 0, 1), 1.35) * 0.78, 0.22, 1.0);
}

interface ActiveHiHatVoice {
  gain: GainNode;
  nodes: AudioScheduledSourceNode[];
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const noiseBuffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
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
): void {
  const now = ctx.currentTime;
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
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);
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
  private activeHiHatVoice: ActiveHiHatVoice | null = null;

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

  chokeHiHat(): void {
    const voice = this.activeHiHatVoice;
    if (!voice || !this.ctx) return;
    this.activeHiHatVoice = null;

    const now = this.ctx.currentTime;
    const currentGain = Math.max(0.0001, voice.gain.gain.value);
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(currentGain, now);
    voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);

    for (const node of voice.nodes) {
      try {
        node.stop(now + 0.02);
      } catch {
        // Ignore nodes that already stopped or were never started
      }
    }
  }

  private playHiHat(
    ctx: AudioContext,
    output: AudioNode,
    gainLevel: number,
    openness: number,
  ): void {
    this.chokeHiHat();

    const now = ctx.currentTime;
    const voiceGain = ctx.createGain();
    voiceGain.connect(output);

    const nodes: AudioScheduledSourceNode[] = [];
    const buffer = this.buffers.hihat;

    if (openness < 0.15) {
      voiceGain.gain.setValueAtTime(Math.max(0.0001, gainLevel), now);
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

      if (buffer) {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(voiceGain);
        source.start(now);
        source.stop(now + 0.11);
        nodes.push(source);
      } else {
        const noise = ctx.createBufferSource();
        noise.buffer = createNoiseBuffer(ctx, 0.11);
        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.value = 5200;
        const burstGain = ctx.createGain();
        burstGain.gain.value = 0.5;

        noise.connect(filter);
        filter.connect(burstGain);
        burstGain.connect(voiceGain);
        noise.start(now);
        noise.stop(now + 0.11);
        nodes.push(noise);
      }
    } else {
      const openRatio = (openness - 0.15) / 0.85;
      const sustainSec = 0.18 + openRatio * (0.72 - 0.18);
      const stopAt = now + sustainSec + 0.02;

      voiceGain.gain.setValueAtTime(Math.max(0.0001, gainLevel), now);
      voiceGain.gain.exponentialRampToValueAtTime(
        Math.max(0.0001, gainLevel * 0.55),
        now + sustainSec * 0.25,
      );
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + sustainSec);

      if (buffer) {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(voiceGain);
        source.start(now);
        source.stop(stopAt);
        nodes.push(source);
      } else {
        const attackNoise = ctx.createBufferSource();
        attackNoise.buffer = createNoiseBuffer(ctx, 0.065);
        const attackFilter = ctx.createBiquadFilter();
        attackFilter.type = 'highpass';
        attackFilter.frequency.value = 5400;
        const attackGain = ctx.createGain();
        attackGain.gain.setValueAtTime(0.45, now);
        attackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

        attackNoise.connect(attackFilter);
        attackFilter.connect(attackGain);
        attackGain.connect(voiceGain);
        attackNoise.start(now);
        attackNoise.stop(now + 0.065);
        nodes.push(attackNoise);
      }

      const washGain = ctx.createGain();
      const washLevel = 0.16 + openRatio * 0.26;
      washGain.gain.setValueAtTime(washLevel, now);
      washGain.gain.exponentialRampToValueAtTime(
        Math.max(0.01, washLevel * 0.25),
        now + sustainSec,
      );
      washGain.connect(voiceGain);

      const washNoise = ctx.createBufferSource();
      washNoise.buffer = createNoiseBuffer(ctx, sustainSec + 0.03);
      const washFilter = ctx.createBiquadFilter();
      washFilter.type = 'highpass';
      washFilter.frequency.value = 5800 - openRatio * 800;
      washNoise.connect(washFilter);
      washFilter.connect(washGain);
      washNoise.start(now);
      washNoise.stop(stopAt);
      nodes.push(washNoise);

      const shimmerFilter = ctx.createBiquadFilter();
      shimmerFilter.type = 'bandpass';
      shimmerFilter.frequency.value = 5000;
      shimmerFilter.Q.value = 0.85;
      const shimmerGain = ctx.createGain();
      shimmerGain.gain.value = 0.28 + openRatio * 0.22;
      shimmerFilter.connect(shimmerGain);
      shimmerGain.connect(washGain);

      for (const freq of [3610, 5430]) {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, now);
        osc.connect(shimmerFilter);
        osc.start(now);
        osc.stop(stopAt);
        nodes.push(osc);
      }
    }

    const voice: ActiveHiHatVoice = { gain: voiceGain, nodes };
    this.activeHiHatVoice = voice;
    let remaining = nodes.length;
    for (const node of nodes) {
      node.addEventListener('ended', () => {
        remaining--;
        if (remaining <= 0 && this.activeHiHatVoice === voice) {
          this.activeHiHatVoice = null;
        }
      });
    }
  }

  play(zone: ZoneId, intensity = 0.85, options?: { openness?: number }): void {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || !this.compressor) return;

    const gainLevel = velocityToGain(intensity);
    if (zone === 'hihat') {
      const openness = clamp(options?.openness ?? 0, 0, 1);
      this.playHiHat(this.ctx, this.compressor, gainLevel, openness);
      return;
    }

    const buffer = this.buffers[zone];

    if (buffer) {
      const source = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      source.buffer = buffer;
      gain.gain.value = gainLevel;
      source.connect(gain);
      gain.connect(this.compressor);
      source.start(0);
      return;
    }

    playSynthFallback(this.ctx, this.compressor, zone, gainLevel);
  }
}
