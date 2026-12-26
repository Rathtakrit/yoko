import type { ZoneId } from '../core';
import { ringOpen } from './openHiHat';

export type DrumSound = ZoneId | 'openHihat';

const SAMPLE_URLS: Record<ZoneId, string> = {
  hihat: './sounds/hihat.wav',
  snare: './sounds/snare.wav',
  kick: './sounds/kick.wav',
};

const SAMPLE_RATE = 48000;
const RETRY_AFTER_MS = 2000;

/**
 * Downloads and decodes the drum sounds. It decodes with an `OfflineAudioContext`, which browsers
 * allow before the first tap, so the first hit already plays the real sample.
 */
export class SampleBank {
  private readonly buffers = new Map<DrumSound, AudioBuffer>();
  private loading: Promise<void> | null = null;
  private failedAtMs = -Infinity;

  get(sound: DrumSound): AudioBuffer | null {
    const buffer = this.buffers.get(sound) ?? null;
    if (!buffer && performance.now() - this.failedAtMs > RETRY_AFTER_MS) void this.load();
    return buffer;
  }

  /** Loads what is still missing. Safe to call at any time. */
  load(): Promise<void> {
    this.loading ??= this.loadMissing().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async loadMissing(): Promise<void> {
    const missing = (Object.keys(SAMPLE_URLS) as ZoneId[]).filter((zone) => !this.buffers.has(zone));
    if (missing.length === 0) return;
    const results = await Promise.allSettled(
      missing.map(async (zone) => {
        const response = await fetch(SAMPLE_URLS[zone]);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
        const buffer = await decoder.decodeAudioData(await response.arrayBuffer());
        this.buffers.set(zone, buffer);
        if (zone !== 'hihat') return;
        const ringing = ringOpen(buffer.getChannelData(0), buffer.sampleRate);
        const open = decoder.createBuffer(1, ringing.length, buffer.sampleRate);
        open.copyToChannel(ringing, 0);
        this.buffers.set('openHihat', open);
      }),
    );
    if (results.some((r) => r.status === 'rejected')) this.failedAtMs = performance.now();
  }
}
