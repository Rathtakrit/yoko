import {
  hueDistance,
  type CalibrationConfig,
  type ColorRole,
  type HitEvent,
  type ZoneId,
} from '../core';

export type UiMode = 'play' | 'pick-stick' | 'pick-foot' | 'zones';

export interface HudElements {
  perfHud: HTMLElement;
  recBtn: HTMLButtonElement;
  recLabel: HTMLElement;
  hitBanner: HTMLElement;
  hitBannerZone: HTMLElement;
  hitBannerCount: HTMLElement;
  modeToolbar: HTMLElement;
  modeTitle: HTMLElement;
  modeHint: HTMLElement;
  toleranceRow: HTMLElement;
  toleranceSlider: HTMLInputElement;
  toleranceValue: HTMLElement;
  modeSecondaryBtn: HTMLButtonElement;
  modeDoneBtn: HTMLButtonElement;
  pickStickBtn: HTMLButtonElement;
  pickFootBtn: HTMLButtonElement;
  zonesBtn: HTMLButtonElement;
  stickSwatch: HTMLElement;
  footSwatch: HTMLElement;
  countHihat: HTMLElement;
  countSnare: HTMLElement;
  countKick: HTMLElement;
  resetCountsBtn: HTMLButtonElement;
  recordingToast: HTMLElement;
  recordingSummary: HTMLElement;
  downloadVideoLink: HTMLAnchorElement;
  downloadJsonLink: HTMLAnchorElement;
  dismissToastBtn: HTMLButtonElement;
  cameraError: HTMLElement;
  cameraErrorTitle: HTMLElement;
  cameraErrorMessage: HTMLElement;
  retryCameraBtn: HTMLButtonElement;
}

const ZONE_LABELS: Record<ZoneId, string> = {
  hihat: 'HI-HAT',
  snare: 'SNARE',
  kick: 'KICK',
};

const BANNER_HIDE_AFTER_MS = 2200;

export function queryHudElements(): HudElements {
  const byId = <T extends HTMLElement>(id: string): T => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing required HUD element #${id}`);
    return el as T;
  };

  return {
    perfHud: byId('perf-hud'),
    recBtn: byId('rec-btn'),
    recLabel: byId('rec-label'),
    hitBanner: byId('hit-banner'),
    hitBannerZone: byId('hit-banner-zone'),
    hitBannerCount: byId('hit-banner-count'),
    modeToolbar: byId('mode-toolbar'),
    modeTitle: byId('mode-title'),
    modeHint: byId('mode-hint'),
    toleranceRow: byId('tolerance-row'),
    toleranceSlider: byId('tolerance-slider'),
    toleranceValue: byId('tolerance-value'),
    modeSecondaryBtn: byId('mode-secondary-btn'),
    modeDoneBtn: byId('mode-done-btn'),
    pickStickBtn: byId('pick-stick-btn'),
    pickFootBtn: byId('pick-foot-btn'),
    zonesBtn: byId('zones-btn'),
    stickSwatch: byId('stick-swatch'),
    footSwatch: byId('foot-swatch'),
    countHihat: byId('count-hihat'),
    countSnare: byId('count-snare'),
    countKick: byId('count-kick'),
    resetCountsBtn: byId('reset-counts-btn'),
    recordingToast: byId('recording-toast'),
    recordingSummary: byId('recording-summary'),
    downloadVideoLink: byId('download-video-link'),
    downloadJsonLink: byId('download-json-link'),
    dismissToastBtn: byId('dismiss-toast-btn'),
    cameraError: byId('camera-error'),
    cameraErrorTitle: byId('camera-error-title'),
    cameraErrorMessage: byId('camera-error-message'),
    retryCameraBtn: byId('retry-camera-btn'),
  };
}

function formatDurationClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const sec = String(totalSec % 60).padStart(2, '0');
  return `${min}:${sec}`;
}

export class HudController {
  private readonly frameTimestamps: number[] = [];
  private smoothedProcessMs = 0;
  private cameraStartedAtMs: number | null = null;
  private counts: Record<ZoneId, number> = { hihat: 0, snare: 0, kick: 0 };
  private lastBannerAtMs = -Infinity;
  private popTimerId: number | null = null;

  constructor(private readonly el: HudElements) {}

  markCameraStarted(nowMs: number): void {
    this.cameraStartedAtMs = nowMs;
    this.frameTimestamps.length = 0;
    this.el.cameraError.classList.add('hidden');
  }

  showCameraError(title: string, message: string): void {
    this.el.cameraErrorTitle.textContent = title;
    this.el.cameraErrorMessage.textContent = message;
    this.el.cameraError.classList.remove('hidden');
  }

  recordFramePerf(nowMs: number, processMs: number): void {
    this.frameTimestamps.push(nowMs);
    while (this.frameTimestamps.length > 0 && nowMs - this.frameTimestamps[0] > 1000) {
      this.frameTimestamps.shift();
    }
    this.smoothedProcessMs =
      this.smoothedProcessMs === 0 ? processMs : this.smoothedProcessMs * 0.8 + processMs * 0.2;

    const fps = this.frameTimestamps.length;
    this.el.perfHud.textContent = `${fps} fps · ${this.smoothedProcessMs.toFixed(1)} ms`;

    const lowFps =
      this.cameraStartedAtMs !== null &&
      nowMs - this.cameraStartedAtMs > 1000 &&
      fps < 25;
    this.el.perfHud.classList.toggle('is-low-fps', lowFps);
  }

  registerHit(hit: HitEvent): void {
    this.counts[hit.zone]++;
    this.syncCounters();

    this.el.hitBannerZone.textContent = ZONE_LABELS[hit.zone];
    this.el.hitBannerCount.textContent = `×${this.counts[hit.zone]}`;
    this.el.hitBanner.classList.remove('hidden', 'is-hihat', 'is-snare', 'is-kick');
    this.el.hitBanner.classList.add(`is-${hit.zone}`, 'is-pop');
    this.lastBannerAtMs = hit.timestampMs;

    if (this.popTimerId !== null) {
      window.clearTimeout(this.popTimerId);
    }
    this.popTimerId = window.setTimeout(() => {
      this.el.hitBanner.classList.remove('is-pop');
    }, 95);
  }

  tickBannerFade(nowMs: number): void {
    if (
      this.lastBannerAtMs > -Infinity &&
      nowMs - this.lastBannerAtMs > BANNER_HIDE_AFTER_MS
    ) {
      this.el.hitBanner.classList.add('hidden');
      this.lastBannerAtMs = -Infinity;
    }
  }

  resetCounts(): void {
    this.counts = { hihat: 0, snare: 0, kick: 0 };
    this.syncCounters();
    this.el.hitBanner.classList.add('hidden');
    this.lastBannerAtMs = -Infinity;
  }

  private syncCounters(): void {
    this.el.countHihat.textContent = String(this.counts.hihat);
    this.el.countSnare.textContent = String(this.counts.snare);
    this.el.countKick.textContent = String(this.counts.kick);
  }

  syncCalibrationSwatches(calibration: CalibrationConfig): void {
    const updateSwatch = (swatch: HTMLElement, color: string | null) => {
      if (color) {
        swatch.style.background = color;
        swatch.classList.add('is-calibrated');
      } else {
        swatch.style.background = 'transparent';
        swatch.classList.remove('is-calibrated');
      }
    };
    updateSwatch(this.el.stickSwatch, calibration.stick?.sampleHex ?? null);
    updateSwatch(this.el.footSwatch, calibration.foot?.sampleHex ?? null);
  }

  syncMode(mode: UiMode, calibration: CalibrationConfig): void {
    this.el.pickStickBtn.classList.toggle('is-active', mode === 'pick-stick');
    this.el.pickFootBtn.classList.toggle('is-active', mode === 'pick-foot');
    this.el.zonesBtn.classList.toggle('is-active', mode === 'zones');

    if (mode === 'play') {
      this.el.modeToolbar.classList.add('hidden');
      return;
    }

    this.el.modeToolbar.classList.remove('hidden');
    this.el.modeHint.classList.remove('is-warning');

    if (mode === 'zones') {
      this.el.modeTitle.textContent = 'Edit Hit Zones';
      this.el.modeHint.textContent = 'Drag pad to move · drag corner to resize';
      this.el.toleranceRow.classList.add('hidden');
      this.el.modeSecondaryBtn.textContent = 'Reset Layout';
      this.el.modeSecondaryBtn.classList.remove('hidden');
      return;
    }

    const role: ColorRole = mode === 'pick-stick' ? 'stick' : 'foot';
    const range = calibration[role];
    this.el.modeTitle.textContent =
      role === 'stick' ? 'Pick Stick Color' : 'Pick Kick Foot Color';

    const colorsTooClose =
      calibration.stick !== null &&
      calibration.foot !== null &&
      hueDistance(calibration.stick.hueCenter, calibration.foot.hueCenter) < 20;

    if (colorsTooClose) {
      this.el.modeHint.textContent =
        'Stick & foot colors are close — distinct tape colors track best';
      this.el.modeHint.classList.add('is-warning');
    } else {
      this.el.modeHint.textContent = range
        ? 'Tap video to re-sample or tune tolerance'
        : 'Tap your colored tape in the video feed';
    }

    if (range) {
      this.el.toleranceRow.classList.remove('hidden');
      this.el.toleranceSlider.value = String(range.hueTolerance);
      this.el.toleranceValue.textContent = `${range.hueTolerance}°`;
      this.el.modeSecondaryBtn.textContent = 'Clear';
      this.el.modeSecondaryBtn.classList.remove('hidden');
    } else {
      this.el.toleranceRow.classList.add('hidden');
      this.el.modeSecondaryBtn.classList.add('hidden');
    }
  }

  setRecorderAvailable(available: boolean): void {
    this.el.recBtn.disabled = !available;
  }

  setRecordingState(recording: boolean, elapsedMs = 0): void {
    this.el.recBtn.classList.toggle('is-recording', recording);
    this.el.recLabel.textContent = recording ? formatDurationClock(elapsedMs) : 'REC';
  }

  showRecordingReadyToast(opts: {
    summary: string;
    videoUrl: string;
    videoFilename: string;
    jsonUrl: string;
    jsonFilename: string;
  }): void {
    this.el.recordingSummary.textContent = opts.summary;
    this.el.downloadVideoLink.href = opts.videoUrl;
    this.el.downloadVideoLink.download = opts.videoFilename;
    this.el.downloadJsonLink.href = opts.jsonUrl;
    this.el.downloadJsonLink.download = opts.jsonFilename;
    this.el.recordingToast.classList.remove('hidden');
  }

  hideRecordingToast(): void {
    this.el.recordingToast.classList.add('hidden');
  }
}
