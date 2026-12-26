import { DrumVoices } from './drumVoices';
import { SampleBank, type DrumSound } from './sampleBank';

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { webkitAudioContext?: typeof AudioContext };
  return typeof AudioContext !== 'undefined'
    ? AudioContext
    : (win.webkitAudioContext ?? null);
}

export class DrumAudioEngine {
  private ctx: AudioContext | null = null;
  private voices: DrumVoices | null = null;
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
      this.voices = new DrumVoices(this.ctx);
    }
    // Safari reports `interrupted` as well as `suspended`.
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  /**
   * Plays a drum at `level` (0 to 1), `delayMs` from now if the hit was predicted ahead of its
   * landing.
   */
  play(sound: DrumSound, level = 0.8, delayMs = 0): void {
    this.unlock();
    if (!this.enabled || !this.ctx || !this.voices) return;
    // Open and closed share a voice, so the next stroke chokes a ringing hi-hat.
    const zone = sound === 'openHihat' ? 'hihat' : sound;
    const startAt = this.ctx.currentTime + Math.max(0, delayMs) / 1000;
    this.voices.play(zone, this.samples.get(sound), level, startAt);
  }
}
