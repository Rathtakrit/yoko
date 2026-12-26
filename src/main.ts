import {
  BlobTracker,
  createInitialMarkers,
  HitDetector,
  KickMotionDetector,
  MarkerTrackManager,
  sampleColorRangeFromPatch,
  StrikeDynamics,
  strikesOpenHiHat,
  withHueTolerance,
  type ColorRole,
  type HitEvent,
  type KickMode,
  type ZoneId,
} from './core';
import { DrumAudioEngine } from './app/audio';
import { BUILD_INFO, logBuildVersion } from './app/buildInfo';
import {
  computeCoverCropRect,
  FrameScanner,
  SCAN_HEIGHT,
  SCAN_WIDTH,
  CameraSession,
} from './app/camera';
import { HudController, queryHudElements, type UiMode } from './app/hud';
import { setupInstall } from './app/install';
import { OverlayRenderer, type PickReticle } from './app/overlayRenderer';
import { DatasetRecorder } from './app/recorder';
import { registerServiceWorker } from './app/serviceWorker';
import { cloneDefaultZones, loadPersistedState, savePersistedState } from './app/storage';
import { ScreenWakeLock } from './app/wakeLock';
import { ZonesEditor } from './app/zonesEditor';

const video = document.getElementById('camera-video') as HTMLVideoElement;
const overlayCanvas = document.getElementById('overlay-canvas') as HTMLCanvasElement;

logBuildVersion();
registerServiceWorker();

const els = queryHudElements();
const stage = els.stage;
const hud = new HudController(els);
const scanner = new FrameScanner();
const blobTracker = new BlobTracker();
const trackManager = new MarkerTrackManager();
const hitDetector = new HitDetector();
const kickMotion = new KickMotionDetector();
const stickDynamics = new StrikeDynamics();
/** A marked foot or knee moves much less than a stick tip. */
const footDynamics = new StrikeDynamics(1.2);
const overlay = new OverlayRenderer();
const recorder = new DatasetRecorder();

const state = loadPersistedState();
const audio = new DrumAudioEngine(state.soundEnabled);

let uiMode: UiMode = 'play';
const wakeLock = new ScreenWakeLock();
const camera = new CameraSession(video, (next) => {
  const live = next.phase === 'live';
  void wakeLock.update(live);
  hud.setCameraView(next);
  hud.setRecorderAvailable(live && DatasetRecorder.isSupported());
  if (live) {
    hud.syncMode(uiMode, state.calibration, state.kick);
    startLoops();
    els.stopCamera.focus({ preventScroll: true });
  } else if (next.phase !== 'requesting' && next.phase !== 'warming') {
    finishRecording();
    resetTracking();
    hud.syncCalibrationSwatches(state.calibration, state.kick.mode);
    setMode('play');
    (next.phase === 'idle' ? els.startCamera : els.retryCameraBtn).focus();
  }
});
let latestScanImage: ImageData | null = null;
let recordingState: 'idle' | 'capturing' | 'stopping' = 'idle';
let latestMarkers = createInitialMarkers();
let latestKickMotionLevel = 0;

const zoneFlashMs: Record<ZoneId, number> = {
  hihat: -Infinity,
  snare: -Infinity,
  kick: -Infinity,
};
let lastHihatOpen = false;
let pickReticle: PickReticle | null = null;
let lastVideoTime = -1;
let lastProcessedMs = -Infinity;
let renderFrameId = 0;
let videoFrameId: number | null = null;

function persist(): void {
  savePersistedState(state);
}

function applyEditedZones(zones: typeof state.zones): void {
  state.zones = zones;
  if (!camera.stream) drawOverlay(performance.now());
}

const zonesEditor = new ZonesEditor(overlayCanvas, {
  getEnabled: () => uiMode === 'zones',
  getZones: () => state.zones,
  onChange: applyEditedZones,
  onCommit: (zones) => {
    applyEditedZones(zones);
    kickMotion.reset();
    persist();
  },
});

let lastSetting: HTMLButtonElement | null = null;

function setMode(next: UiMode, trigger?: HTMLButtonElement): void {
  if (next === 'zones' && !camera.stream && stage.dataset.camera !== 'idle') camera.stop();
  if (trigger) lastSetting = trigger;
  uiMode = next;
  zonesEditor.setEnabled(next === 'zones');
  hud.syncMode(uiMode, state.calibration, state.kick);
  if (!camera.stream && next === 'zones') drawOverlay(performance.now());
  if (next === 'play') {
    lastSetting?.focus({ preventScroll: true });
    lastSetting = null;
  } else {
    els.modeTitle.focus({ preventScroll: true });
    stage.scrollIntoView({ block: 'nearest' });
  }
}

function resizeCanvas(): void {
  const rect = stage.getBoundingClientRect();
  overlay.resize(overlayCanvas, rect.width, rect.height);
  if (!camera.stream && uiMode === 'zones') drawOverlay(performance.now());
}

const resizeObserver = new ResizeObserver(resizeCanvas);
resizeObserver.observe(stage);
resizeCanvas();

hud.setBuildVersion(BUILD_INFO.shortLabel, `${BUILD_INFO.label} · ${BUILD_INFO.builtAt}`);
hud.syncSoundEnabled(state.soundEnabled);
els.openHihat.setAttribute('aria-checked', String(state.openHihat));
hud.syncCalibrationSwatches(state.calibration, state.kick.mode);
hud.syncMode(uiMode, state.calibration, state.kick);
hud.setRecorderAvailable(false);

const unlockAudio = () => audio.unlock();
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && camera.stream) audio.unlock();
});

setupInstall();
els.guideBtn.addEventListener('click', () => els.guide.showModal());

for (const target of [stage, ...els.pads]) {
  target.addEventListener('contextmenu', (event) => event.preventDefault());
}

for (const pad of els.pads) {
  const play = () => audio.play(pad.dataset.preview as ZoneId);
  pad.addEventListener('pointerdown', (event) => {
    if (!pad.disabled && event.button === 0) play();
  });
  pad.addEventListener('click', (event) => {
    if (event.detail === 0) play(); // Keyboard and assistive activation.
  });
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && uiMode !== 'play' && !document.querySelector('dialog[open]')) {
    setMode('play');
  }
});

els.soundBtn.addEventListener('click', () => {
  state.soundEnabled = !state.soundEnabled;
  audio.setEnabled(state.soundEnabled);
  hud.syncSoundEnabled(state.soundEnabled);
  persist();
});

els.trackingPrompt.addEventListener('click', () => setMode('pick-stick', els.pickStickBtn));
els.pickStickBtn.addEventListener('click', () => setMode('pick-stick', els.pickStickBtn));
els.kickBtn.addEventListener('click', () => setMode('kick', els.kickBtn));
els.zonesBtn.addEventListener('click', () => setMode('zones', els.zonesBtn));

els.openHihat.addEventListener('click', () => {
  state.openHihat = !state.openHihat;
  els.openHihat.setAttribute('aria-checked', String(state.openHihat));
  persist();
  if (!camera.stream) drawOverlay(performance.now());
});

els.modeDoneBtn.addEventListener('click', () => {
  setMode('play');
});

els.resetCountsBtn.addEventListener('click', () => {
  hud.resetCounts();
  hitDetector.reset();
  kickMotion.reset();
});

els.dismissToastBtn.addEventListener('click', () => {
  hud.hideRecordingToast();
});

for (const btn of els.kickModeButtons) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.kickMode as KickMode | undefined;
    if (!mode || state.kick.mode === mode) return;
    state.kick = { ...state.kick, mode };
    kickMotion.reset();
    latestKickMotionLevel = 0;
    persist();
    hud.syncCalibrationSwatches(state.calibration, state.kick.mode);
    hud.syncMode(uiMode, state.calibration, state.kick);
  });
}

els.sensitivitySlider.addEventListener('input', () => {
  const sensitivity = Math.round(Number(els.sensitivitySlider.value));
  state.kick = { ...state.kick, sensitivity };
  els.sensitivityValue.textContent = String(sensitivity);
  persist();
});

els.modeSecondaryBtn.addEventListener('click', () => {
  if (uiMode === 'pick-stick' || (uiMode === 'kick' && state.kick.mode === 'color')) {
    const role: ColorRole = uiMode === 'pick-stick' ? 'stick' : 'foot';
    state.calibration[role] = null;
    persist();
    hud.syncCalibrationSwatches(state.calibration, state.kick.mode);
    hud.syncMode(uiMode, state.calibration, state.kick);
    return;
  }

  if (uiMode === 'zones') {
    state.zones = cloneDefaultZones();
    if (!camera.stream) drawOverlay(performance.now());
    kickMotion.reset();
    persist();
  }
});

els.toleranceSlider.addEventListener('input', () => {
  const role: ColorRole | null =
    uiMode === 'pick-stick'
      ? 'stick'
      : uiMode === 'kick' && state.kick.mode === 'color'
        ? 'foot'
        : null;
  if (!role) return;

  const current = state.calibration[role];
  if (!current) return;
  const tol = Number(els.toleranceSlider.value);
  state.calibration[role] = withHueTolerance(current, tol);
  els.toleranceValue.textContent = `${state.calibration[role]!.hueTolerance}°`;
  persist();
});

els.recBtn.addEventListener('click', () => {
  if (!camera.stream || !DatasetRecorder.isSupported() || recordingState === 'stopping') return;

  if (recordingState === 'idle') {
    hud.hideRecordingToast();
    const rect = stage.getBoundingClientRect();
    const crop = computeCoverCropRect(
      video.videoWidth,
      video.videoHeight,
      rect.width,
      rect.height,
    );
    recorder.start(
      camera.stream,
      {
        buildVersion: BUILD_INFO.label,
        createdAtIso: new Date().toISOString(),
        scanResolution: { width: SCAN_WIDTH, height: SCAN_HEIGHT },
        videoResolution: { width: video.videoWidth, height: video.videoHeight },
        stageSize: { width: Math.round(rect.width), height: Math.round(rect.height) },
        crop,
      },
      state.calibration,
      state.zones,
      state.kick,
    );
    recordingState = 'capturing';
    hud.setRecordingState(true, 0);
    return;
  }

  finishRecording();
});

function finishRecording(): void {
  if (recordingState !== 'capturing') return;
  recordingState = 'stopping';
  void recorder
    .stop()
    .then((completed) => {
      hud.setRecordingState(false);
      const sec = (completed.durationMs / 1000).toFixed(1);
      hud.showRecordingReadyToast({
        summary: `${sec}s · ${completed.frameCount} frames · ${completed.hitCount} hits`,
        videoUrl: completed.videoUrl,
        videoFilename: completed.videoFilename,
        jsonUrl: completed.jsonUrl,
        jsonFilename: completed.jsonFilename,
      });
    })
    .finally(() => {
      recordingState = 'idle';
    });
}

overlayCanvas.addEventListener('pointerdown', (ev: PointerEvent) => {
  const role: ColorRole | null =
    uiMode === 'pick-stick'
      ? 'stick'
      : uiMode === 'kick' && state.kick.mode === 'color'
        ? 'foot'
        : null;
  if (!role || !latestScanImage) return;

  const rect = overlayCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const nx = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
  const ny = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
  const existingTol = state.calibration[role]?.hueTolerance ?? 18;

  const range = sampleColorRangeFromPatch(
    latestScanImage.data,
    latestScanImage.width,
    latestScanImage.height,
    nx,
    ny,
    3,
    existingTol,
  );

  state.calibration[role] = range;
  pickReticle = {
    x: nx,
    y: ny,
    color: range.sampleHex,
    startedAtMs: performance.now(),
  };

  persist();
  hud.syncCalibrationSwatches(state.calibration, state.kick.mode);
  hud.syncMode(uiMode, state.calibration, state.kick);
});

function strikeLevel(hit: HitEvent): number {
  // Motion in the kick zone says when the foot lands, but not how hard.
  if (hit.tracker === 'kick-motion') return 0.85;
  return (hit.tracker === 'foot' ? footDynamics : stickDynamics).level(hit.vy);
}

function handleHits(hits: HitEvent[]): void {
  for (const hit of hits) {
    zoneFlashMs[hit.zone] = hit.timestampMs;
    hud.registerHit(hit);
    const open = state.openHihat && hit.zone === 'hihat' && strikesOpenHiHat(hit.x, state.zones);
    if (hit.zone === 'hihat') lastHihatOpen = open;
    audio.play(open ? 'openHihat' : hit.zone, strikeLevel(hit), hit.soundMs - performance.now());
    recorder.recordHit(hit);
  }
}

function processVideoFrame(nowMs: number): void {
  const start = performance.now();
  const rect = stage.getBoundingClientRect();
  const captured = scanner.captureMirroredFrame(video, rect.width, rect.height);
  if (!captured) return;

  lastProcessedMs = nowMs;
  latestScanImage = captured.imageData;

  const detection = blobTracker.detect(
    captured.imageData.data,
    captured.imageData.width,
    captured.imageData.height,
    state.calibration,
  );
  latestMarkers = trackManager.update(detection, nowMs);
  if (state.calibration.stick) {
    hud.showStickCount(
      Number(latestMarkers['stick-0'].visible) + Number(latestMarkers['stick-1'].visible),
    );
  }

  const hits: HitEvent[] =
    uiMode !== 'zones'
      ? hitDetector.process(latestMarkers, state.zones, nowMs, {
          enableColorKick: state.kick.mode === 'color',
        })
      : [];

  if (uiMode !== 'zones' && state.kick.mode !== 'color') {
    const stickMask = state.calibration.stick ? blobTracker.getMask() : null;
    const motionSample = kickMotion.process(
      captured.imageData.data,
      captured.imageData.width,
      captured.imageData.height,
      state.zones.kick,
      state.kick,
      nowMs,
      stickMask,
    );
    latestKickMotionLevel = motionSample.level;
    if (motionSample.hit) {
      hits.push(motionSample.hit);
    }
  } else {
    latestKickMotionLevel = 0;
  }

  handleHits(hits);

  const elapsed = performance.now() - start;
  recorder.recordFrame(nowMs, elapsed, latestMarkers);
  hud.recordFramePerf(nowMs, elapsed);
}

function drawOverlay(now: number): void {
  overlay.render(overlayCanvas, {
    zones: state.zones,
    zoneFlashMs,
    openHihat: state.openHihat,
    lastHihatOpen,
    markers: latestMarkers,
    calibration: state.calibration,
    kickMode: state.kick.mode,
    kickMotionLevel: latestKickMotionLevel,
    editZones: uiMode === 'zones',
    activeEditZoneId: zonesEditor.activeZoneId,
    pickReticle,
    nowMs: now,
  });
}

function startLoops(): void {
  if (typeof video.requestVideoFrameCallback === 'function') {
    const onVideoFrame = (now: number) => {
      processVideoFrame(now);
      videoFrameId = video.requestVideoFrameCallback(onVideoFrame);
    };
    videoFrameId = video.requestVideoFrameCallback(onVideoFrame);
  }

  const renderTick = (now: number) => {
    if (
      typeof video.requestVideoFrameCallback !== 'function' &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      (video.currentTime !== lastVideoTime || now - lastProcessedMs > 40)
    ) {
      lastVideoTime = video.currentTime;
      processVideoFrame(now);
    }

    if (recorder.isRecording) {
      hud.setRecordingState(true, recorder.elapsedMs(now));
    }

    hud.tickBannerFade(now);

    drawOverlay(now);
    renderFrameId = requestAnimationFrame(renderTick);
  };
  renderFrameId = requestAnimationFrame(renderTick);
}

els.startCamera.addEventListener('click', () => camera.start());
els.retryCameraBtn.addEventListener('click', () => camera.start());
els.stopCamera.addEventListener('click', () => camera.stop());

function resetTracking(): void {
  cancelAnimationFrame(renderFrameId);
  if (videoFrameId !== null) video.cancelVideoFrameCallback(videoFrameId);
  latestScanImage = null;
  trackManager.reset();
  stickDynamics.reset();
  footDynamics.reset();
  latestMarkers = createInitialMarkers();
  pickReticle = null;
  latestKickMotionLevel = 0;
  lastVideoTime = -1;
  hitDetector.reset();
  kickMotion.reset();
}
