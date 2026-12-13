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
  pads: HTMLButtonElement[];
  resetCountsBtn: HTMLButtonElement;
  recordingToast: HTMLDialogElement;
  recordingSummary: HTMLElement;
  downloadVideoLink: HTMLAnchorElement;
  downloadJsonLink: HTMLAnchorElement;
  dismissToastBtn: HTMLButtonElement;
  soundLabel: HTMLElement;
  previewHint: HTMLElement;
  trackingPrompt: HTMLButtonElement;
  stickLabel: HTMLElement;
  sampleStatus: HTMLElement;
  sampleSwatch: HTMLElement;
  sampleLabel: HTMLElement;
  cameraStatus: HTMLElement;
  stage: HTMLElement;
  startCamera: HTMLButtonElement;
  startLabel: HTMLElement;
  stopCamera: HTMLButtonElement;
  guide: HTMLDialogElement;
  guideBtn: HTMLButtonElement;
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
    pads: Array.from(document.querySelectorAll<HTMLButtonElement>('[data-preview]')),
    resetCountsBtn: byId('reset-counts-btn'),
    recordingToast: byId('recording-toast'),
    recordingSummary: byId('recording-summary'),
    downloadVideoLink: byId('download-video-link'),
    downloadJsonLink: byId('download-json-link'),
    dismissToastBtn: byId('dismiss-toast-btn'),
    soundLabel: byId('sound-label'),
    previewHint: byId('preview-hint'),
    trackingPrompt: byId('tracking-prompt'),
    stickLabel: byId('stick-label'),
    sampleStatus: byId('sample-status'),
    sampleSwatch: byId('sample-swatch'),
    sampleLabel: byId('sample-label'),
    cameraStatus: byId('camera-status'),
    stage: byId('stage'),
    startCamera: byId('start-camera-btn'),
    startLabel: byId('start-label'),
    stopCamera: byId('stop-camera-btn'),
    guide: byId('guide'),
    guideBtn: byId('guide-btn'),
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
    this.el.soundLabel.textContent = enabled ? 'Sound on' : 'Sound off';
    this.el.previewHint.textContent = enabled
      ? 'Tap a drum to preview its sound'
      : 'Turn on sound to preview drums';
    for (const pad of this.el.pads) pad.disabled = !enabled;
    this.el.soundBtn.setAttribute('aria-pressed', String(enabled));
    this.el.soundIconOn.classList.toggle('hidden', !enabled);
    this.el.soundIconOff.classList.toggle('hidden', enabled);
  }

  setCameraView(view: 'idle' | 'starting' | 'live' | 'error'): void {
    this.el.stage.dataset.camera = view;
    this.el.cameraStatus.textContent = {
      idle: 'Camera off',
      starting: 'Connecting',
      live: 'Live',
      error: 'Camera off',
    }[view];
    this.el.startCamera.disabled = view === 'starting';
    this.el.startLabel.textContent = view === 'starting' ? 'Starting…' : 'Start camera';
    this.el.cameraError.classList.toggle('hidden', view !== 'error');
    this.el.perfText.textContent = '';
    this.el.hitBanner.classList.add('hidden');
  }

  markCameraStarted(nowMs: number): void {
    this.cameraStartedAtMs = nowMs;
    this.frameTimestamps.length = 0;
    this.setCameraView('live');
  }

  showCameraError(title: string, message: string): void {
    this.el.cameraErrorTitle.textContent = title;
    this.el.cameraErrorMessage.textContent = message;
    this.setCameraView('error');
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
    const update = (counter: HTMLElement, count: number) => {
      counter.textContent = String(count);
      counter.classList.toggle('many-hits', count >= 1000);
    };
    update(this.el.countHihat, this.counts.hihat);
    update(this.el.countSnare, this.counts.snare);
    update(this.el.countKick, this.counts.kick);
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
    this.el.stickLabel.textContent = calibration.stick ? 'Change' : 'Pick color';
    this.el.kickBtnLabel.textContent = KICK_MODE_NAMES[kickMode];
  }

  showStickCount(count: number): void {
    const label = count === 1 ? '1 stick visible' : `${count} sticks visible`;
    if (this.el.stickLabel.textContent === label) return;
    this.el.stickLabel.textContent = label;
    if (this.el.stage.dataset.mode === 'pick-stick') this.el.sampleLabel.textContent = label;
  }

  syncHiHatPedal(config: HiHatPedalConfig): void {
    this.el.hhPedalBtnLabel.textContent = config.enabled ? 'On' : 'Off';
  }

  syncMode(
    mode: UiMode,
    calibration: CalibrationConfig,
    kick: KickConfig,
    hhPedal: HiHatPedalConfig,
  ): void {
    this.el.stage.dataset.mode = mode;
    const modeButtons: readonly [HTMLButtonElement, UiMode][] = [
      [this.el.pickStickBtn, 'pick-stick'],
      [this.el.kickBtn, 'kick'],
      [this.el.hhPedalBtn, 'hh-pedal'],
      [this.el.zonesBtn, 'zones'],
    ];
    for (const [button, buttonMode] of modeButtons) {
      const active = mode === buttonMode;
      button.setAttribute('aria-expanded', String(active));
      button.setAttribute('aria-controls', 'mode-toolbar');
    }

    const live = this.el.stage.dataset.camera === 'live';
    this.el.trackingPrompt.classList.toggle('hidden', !live || mode !== 'play' || !!calibration.stick);
    if (mode === 'play') {
      this.el.modeToolbar.classList.add('hidden');
      return;
    }

    const sample =
      mode === 'pick-stick'
        ? calibration.stick
        : mode === 'kick' && kick.mode === 'color'
          ? calibration.foot
          : null;
    this.el.sampleStatus.classList.toggle('hidden', !sample);
    if (sample) {
      this.el.sampleSwatch.style.background = sample.sampleHex;
      this.el.sampleLabel.textContent = mode === 'pick-stick' && live
        ? this.el.stickLabel.textContent
        : 'Selected color';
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
      this.el.modeHint.textContent = 'Drag a zone to move it or a corner to resize it. Changes save automatically.';
      this.el.modeSecondaryBtn.textContent = 'Reset layout';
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
        this.el.modeHint.textContent = live
          ? 'Rest your left thigh in the pedal zone and press Set closed. Lift to open the hi-hat.'
          : 'Start the camera to set the closed position for your left thigh.';
        this.el.sensitivityRow.classList.remove('hidden');
        this.el.sensitivitySlider.value = String(hhPedal.sensitivity);
        this.el.sensitivityValue.textContent = String(hhPedal.sensitivity);
        this.el.modeSecondaryBtn.textContent = 'Set closed';
        this.el.modeSecondaryBtn.classList.toggle('hidden', !live);
      } else {
        this.el.modeHint.textContent = 'The hi-hat stays closed when the pedal is off.';
      }
      return;
    }

    if (mode === 'pick-stick') {
      this.el.modeTitle.textContent = 'Stick color';
      this.el.modeHint.textContent = !live
        ? 'Wrap both tips in the same bright tape. Start the camera to pick that color.'
        : calibration.stick
          ? 'Tap a tip to sample again. Increase tolerance if a stick disappears.'
          : 'Tap the bright tape on a stick tip in the camera view.';

      if (calibration.stick) {
        this.el.toleranceRow.classList.remove('hidden');
        this.el.toleranceSlider.value = String(calibration.stick.hueTolerance);
        this.el.toleranceValue.textContent = `${calibration.stick.hueTolerance}°`;
        this.el.modeSecondaryBtn.textContent = 'Clear';
        this.el.modeSecondaryBtn.classList.remove('hidden');
      }
      return;
    }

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

      if (!live) {
        this.el.modeHint.textContent = 'Start the camera to sample the tape on your foot.';
      } else if (colorsTooClose) {
        this.el.modeHint.textContent =
          'Stick and foot colors are close. Use two different tape colors.';
        this.el.modeHint.classList.add('is-warning');
      } else {
        this.el.modeHint.textContent = calibration.foot
          ? 'Tap video to sample again, or adjust tolerance.'
          : 'Tap the tape on your foot in the camera view.';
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

    const motion = kick.mode === 'stomp' ? 'Stomp down' : 'Shake your leg';
    this.el.modeHint.textContent = `Place the kick zone over your right knee or foot. ${motion} to play.`;
    this.el.sensitivityRow.classList.remove('hidden');
    this.el.sensitivitySlider.value = String(kick.sensitivity);
    this.el.sensitivityValue.textContent = String(kick.sensitivity);
  }

  setRecorderAvailable(available: boolean): void {
    this.el.recBtn.disabled = !available;
    this.el.recBtn.title = available
      ? 'Record video and hit data'
      : this.el.stage.dataset.camera === 'live'
        ? 'Recording is unavailable in this browser'
        : 'Start the camera to record';
  }

  setRecordingState(recording: boolean, elapsedMs = 0): void {
    const label = recording ? `Stop · ${formatDurationClock(elapsedMs)}` : 'Record';
    if (this.el.recLabel.textContent === label) return;
    this.el.stopCamera.disabled = recording;
    this.el.recBtn.classList.toggle('is-recording', recording);
    this.el.recLabel.textContent = label;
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
    this.el.recordingToast.showModal();
  }

  hideRecordingToast(): void {
    this.el.recordingToast.close();
  }
}
