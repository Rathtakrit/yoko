import {
  hueDistance,
  type CalibrationConfig,
  type HiHatPedalConfig,
  type HitEvent,
  type KickConfig,
  type KickMode,
  type ZoneId,
} from '../core';

export type UiMode = 'play' | 'pick-stick' | 'kick' | 'hh-pedal' | 'zones';

export interface HudElements {
  buildVersion: HTMLElement;
  perfHud: HTMLElement;
  perfText: HTMLElement;
  soundBtn: HTMLButtonElement;
  soundIconOn: HTMLElement;
  soundIconOff: HTMLElement;
  recBtn: HTMLButtonElement;
  recLabel: HTMLElement;
  hitBanner: HTMLElement;
  hitBannerZone: HTMLElement;
  hitBannerCount: HTMLElement;
  modeToolbar: HTMLElement;
  modeTitle: HTMLElement;
  modeHint: HTMLElement;
  kickModeRow: HTMLElement;
  kickModeButtons: HTMLButtonElement[];
  hhPedalRow: HTMLElement;
  hhPedalButtons: HTMLButtonElement[];
  sensitivityRow: HTMLElement;
  sensitivitySlider: HTMLInputElement;
  sensitivityValue: HTMLElement;
  toleranceRow: HTMLElement;
  toleranceSlider: HTMLInputElement;
  toleranceValue: HTMLElement;
  modeSecondaryBtn: HTMLButtonElement;
  modeDoneBtn: HTMLButtonElement;
  pickStickBtn: HTMLButtonElement;
  kickBtn: HTMLButtonElement;
  kickBtnLabel: HTMLElement;
  hhPedalBtn: HTMLButtonElement;
  hhPedalBtnLabel: HTMLElement;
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

const KICK_MODE_NAMES: Record<KickMode, string> = {
  stomp: 'Stomp',
  shake: 'Shake',
  color: 'Color',
};

const BANNER_HIDE_AFTER_MS = 2200;

export function queryHudElements(): HudElements {
  const byId = <T extends HTMLElement>(id: string): T => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing required HUD element #${id}`);
    return el as T;
  };

  return {
    buildVersion: byId('build-version'),
    perfHud: byId('perf-hud'),
    perfText: byId('perf-text'),
    soundBtn: byId('sound-btn'),
    soundIconOn: byId('sound-icon-on'),
    soundIconOff: byId('sound-icon-off'),
    recBtn: byId('rec-btn'),
    recLabel: byId('rec-label'),
    hitBanner: byId('hit-banner'),
    hitBannerZone: byId('hit-banner-zone'),
    hitBannerCount: byId('hit-banner-count'),
    modeToolbar: byId('mode-toolbar'),
    modeTitle: byId('mode-title'),
    modeHint: byId('mode-hint'),
    kickModeRow: byId('kick-mode-row'),
    kickModeButtons: Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-kick-mode]'),
    ),
    hhPedalRow: byId('hh-pedal-row'),
    hhPedalButtons: Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-hh-pedal-enabled]'),
    ),
    sensitivityRow: byId('sensitivity-row'),
    sensitivitySlider: byId('sensitivity-slider'),
    sensitivityValue: byId('sensitivity-value'),
    toleranceRow: byId('tolerance-row'),
    toleranceSlider: byId('tolerance-slider'),
    toleranceValue: byId('tolerance-value'),
    modeSecondaryBtn: byId('mode-secondary-btn'),
    modeDoneBtn: byId('mode-done-btn'),
    pickStickBtn: byId('pick-stick-btn'),
    kickBtn: byId('kick-btn'),
    kickBtnLabel: byId('kick-btn-label'),
    hhPedalBtn: byId('hh-pedal-btn'),
    hhPedalBtnLabel: byId('hh-pedal-btn-label'),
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

  setBuildVersion(shortLabel: string, fullLabel: string): void {
    this.el.buildVersion.textContent = shortLabel;
    this.el.buildVersion.title = fullLabel;
  }

  syncSoundEnabled(enabled: boolean): void {
    this.el.soundBtn.classList.toggle('is-on', enabled);
    this.el.soundBtn.setAttribute('aria-pressed', String(enabled));
    this.el.soundIconOn.classList.toggle('hidden', !enabled);
    this.el.soundIconOff.classList.toggle('hidden', enabled);
  }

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
    this.el.perfText.textContent = `${fps} fps · ${this.smoothedProcessMs.toFixed(1)} ms`;

    const lowFps =
      this.cameraStartedAtMs !== null &&
      nowMs - this.cameraStartedAtMs > 1000 &&
      fps < 25;
    this.el.perfHud.classList.toggle('is-low-fps', lowFps);
  }

  registerHit(hit: HitEvent): void {
    this.counts[hit.zone]++;
    this.syncCounters();

    this.el.hitBannerZone.textContent =
      hit.zone === 'hihat' && (hit.openness ?? 0) >= 0.2
        ? 'HI-HAT OPEN'
        : ZONE_LABELS[hit.zone];
    this.el.hitBannerCount.textContent = `x${this.counts[hit.zone]}`;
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

  syncCalibrationSwatches(calibration: CalibrationConfig, kickMode: KickMode): void {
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
    this.el.footSwatch.classList.toggle('hidden', kickMode !== 'color');
    this.el.kickBtnLabel.textContent = `Kick · ${KICK_MODE_NAMES[kickMode]}`;
  }

  syncHiHatPedal(config: HiHatPedalConfig): void {
    this.el.hhPedalBtnLabel.textContent = `Hi-hat · ${config.enabled ? 'On' : 'Off'}`;
  }

  syncMode(
    mode: UiMode,
    calibration: CalibrationConfig,
    kick: KickConfig,
    hhPedal: HiHatPedalConfig,
  ): void {
    const modeButtons: readonly [HTMLButtonElement, UiMode][] = [
      [this.el.pickStickBtn, 'pick-stick'],
      [this.el.kickBtn, 'kick'],
      [this.el.hhPedalBtn, 'hh-pedal'],
      [this.el.zonesBtn, 'zones'],
    ];
    for (const [button, buttonMode] of modeButtons) {
      const active = mode === buttonMode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-controls', 'mode-toolbar');
    }

    if (mode === 'play') {
      this.el.modeToolbar.classList.add('hidden');
      return;
    }

    this.el.modeToolbar.classList.remove('hidden');
    this.el.modeHint.classList.remove('is-warning');
    this.el.kickModeRow.classList.add('hidden');
    this.el.hhPedalRow.classList.add('hidden');
    this.el.sensitivityRow.classList.add('hidden');
    this.el.toleranceRow.classList.add('hidden');
    this.el.modeSecondaryBtn.classList.add('hidden');

    if (mode === 'zones') {
      this.el.modeTitle.textContent = 'Edit hit zones';
      this.el.modeHint.textContent = 'Drag a pad to move it, or drag a corner to resize it.';
      this.el.modeSecondaryBtn.textContent = 'Reset Layout';
      this.el.modeSecondaryBtn.classList.remove('hidden');
      return;
    }

    if (mode === 'hh-pedal') {
      this.el.modeTitle.textContent = 'Hi-hat pedal';
      this.el.hhPedalRow.classList.remove('hidden');
      for (const btn of this.el.hhPedalButtons) {
        const btnEnabled = btn.dataset.hhPedalEnabled === 'true';
        btn.classList.toggle('is-active', btnEnabled === hhPedal.enabled);
        btn.setAttribute('aria-pressed', String(btnEnabled === hhPedal.enabled));
      }

      if (hhPedal.enabled) {
        this.el.modeHint.textContent =
          'Place HH PEDAL over your left thigh. Lift to open hi-hat.';
        this.el.sensitivityRow.classList.remove('hidden');
        this.el.sensitivitySlider.value = String(hhPedal.sensitivity);
        this.el.sensitivityValue.textContent = String(hhPedal.sensitivity);
        this.el.modeSecondaryBtn.textContent = 'Set Closed';
        this.el.modeSecondaryBtn.classList.remove('hidden');
      } else {
        this.el.modeHint.textContent = 'Pedal off — hi-hat stays crisp and closed.';
      }
      return;
    }

    if (mode === 'pick-stick') {
      this.el.modeTitle.textContent = 'Pick stick tape';
      this.el.modeHint.textContent = calibration.stick
        ? 'Tap video to sample again, or adjust tolerance.'
        : 'Tap your colored tape in the video feed.';

      if (calibration.stick) {
        this.el.toleranceRow.classList.remove('hidden');
        this.el.toleranceSlider.value = String(calibration.stick.hueTolerance);
        this.el.toleranceValue.textContent = `${calibration.stick.hueTolerance}°`;
        this.el.modeSecondaryBtn.textContent = 'Clear';
        this.el.modeSecondaryBtn.classList.remove('hidden');
      }
      return;
    }

    // mode === 'kick'
    this.el.modeTitle.textContent = 'Kick tracking';
    this.el.kickModeRow.classList.remove('hidden');
    for (const btn of this.el.kickModeButtons) {
      btn.classList.toggle('is-active', btn.dataset.kickMode === kick.mode);
      btn.setAttribute('aria-pressed', String(btn.dataset.kickMode === kick.mode));
    }

    if (kick.mode === 'color') {
      const colorsTooClose =
        calibration.stick !== null &&
        calibration.foot !== null &&
        hueDistance(calibration.stick.hueCenter, calibration.foot.hueCenter) < 20;

      if (colorsTooClose) {
        this.el.modeHint.textContent =
          'Stick and foot colors are close. Pick a brighter tape color.';
        this.el.modeHint.classList.add('is-warning');
      } else {
        this.el.modeHint.textContent = calibration.foot
          ? 'Tap video to sample again, or adjust tolerance.'
          : 'Tap your colored tape in the video feed.';
      }

      if (calibration.foot) {
        this.el.toleranceRow.classList.remove('hidden');
        this.el.toleranceSlider.value = String(calibration.foot.hueTolerance);
        this.el.toleranceValue.textContent = `${calibration.foot.hueTolerance}°`;
        this.el.modeSecondaryBtn.textContent = 'Clear';
        this.el.modeSecondaryBtn.classList.remove('hidden');
      }
      return;
    }

    this.el.modeHint.textContent = 'Place KICK over your thigh, knee, or foot.';
    this.el.sensitivityRow.classList.remove('hidden');
    this.el.sensitivitySlider.value = String(kick.sensitivity);
    this.el.sensitivityValue.textContent = String(kick.sensitivity);
  }

  setRecorderAvailable(available: boolean): void {
    this.el.recBtn.disabled = !available;
  }

  setRecordingState(recording: boolean, elapsedMs = 0): void {
    this.el.recBtn.classList.toggle('is-recording', recording);
    this.el.recLabel.textContent = recording ? `Stop · ${formatDurationClock(elapsedMs)}` : 'Record';
    this.el.recBtn.setAttribute('aria-label', recording ? 'Stop recording' : 'Start recording');
    this.el.recBtn.setAttribute('aria-pressed', String(recording));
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
