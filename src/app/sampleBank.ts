import type { ZoneId } from '../core';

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
  private readonly buffers = new Map<ZoneId, AudioBuffer>();
  private loading: Promise<void> | null = null;
  private failedAtMs = -Infinity;

  get(zone: ZoneId): AudioBuffer | null {
    const buffer = this.buffers.get(zone) ?? null;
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
        this.buffers.set(zone, await decoder.decodeAudioData(await response.arrayBuffer()));
      }),
    );
    if (results.some((r) => r.status === 'rejected')) this.failedAtMs = performance.now();
  }
}
