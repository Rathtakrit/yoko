import type { ZoneId } from '../core';

/** Evens out the loudness of the recorded drums. */
const TRIM: Record<ZoneId, number> = { hihat: 1.5, snare: 1.4, kick: 1.05 };
const QUIETEST_GAIN = 0.2;
/** A soft stroke is duller as well as quieter. The hi-hat is nearly all treble, so it needs less. */
const SOFT_TREBLE_DB: Record<ZoneId, number> = { hihat: -4, snare: -11, kick: -11 };
const TREBLE_HZ = 3000;
/** How fast a drum's last sound makes room for its next one, as a time constant in seconds. */
const RETRIGGER_FADE = 0.025;
const HEADROOM = 4;

export function strikeGain(level: number): number {
  const l = Math.min(1, Math.max(0, level));
  return QUIETEST_GAIN + (1 - QUIETEST_GAIN) * l ** 1.3;
}

/** Passes normal levels through and rounds off peaks when several drums land together. */
export function softClip(x: number): number {
  const knee = 0.7;
  const size = Math.abs(x);
  return size <= knee ? x : Math.sign(x) * (knee + (1 - knee) * Math.tanh((size - knee) / (1 - knee)));
}

/** Plays drum sounds into an audio context. A compressor would add 6 ms of delay, so peaks are clipped softly. */
export class DrumVoices {
  private readonly output: GainNode;
  private readonly ringing = new Map<ZoneId, GainNode>();

  constructor(private readonly ctx: BaseAudioContext) {
    this.output = ctx.createGain();
    this.output.gain.value = 1 / HEADROOM;
    const clip = ctx.createWaveShaper();
    clip.curve = Float32Array.from({ length: 4097 }, (_, i) => softClip((i / 2048 - 1) * HEADROOM));
    this.output.connect(clip).connect(ctx.destination);
  }

  /** `level` runs from 0 to 1. Without a sample the drum is synthesised. */
  play(zone: ZoneId, buffer: AudioBuffer | null, level: number, startAt: number): void {
    this.ringing.get(zone)?.gain.setTargetAtTime(0, startAt, RETRIGGER_FADE);

    const gain = this.ctx.createGain();
    gain.gain.value = strikeGain(level) * TRIM[zone];
    gain.connect(this.output);
    this.ringing.set(zone, gain);

    if (!buffer) {
      playSynth(this.ctx, gain, zone, startAt);
      return;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    // Real strokes never sound identical, and exact copies make a roll buzz.
    source.playbackRate.value = 0.985 + Math.random() * 0.03;
    const tone = this.ctx.createBiquadFilter();
    tone.type = 'highshelf';
    tone.frequency.value = TREBLE_HZ;
    tone.gain.value = SOFT_TREBLE_DB[zone] * (1 - Math.min(1, Math.max(0, level)));
    source.connect(tone).connect(gain);
    source.start(startAt);
  }
}

/** Stands in for a sample that has not loaded. */
function playSynth(ctx: BaseAudioContext, output: AudioNode, zone: ZoneId, now: number): void {
  const gain = ctx.createGain();
  gain.connect(output);

  if (zone === 'kick') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
    gain.gain.setValueAtTime(0.8, now);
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

  gain.gain.setValueAtTime(zone === 'snare' ? 0.5 : 0.35, now);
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
    bodyGain.gain.setValueAtTime(0.35, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    body.connect(bodyGain);
    bodyGain.connect(output);
    body.start(now);
    body.stop(now + 0.09);
  }
}
