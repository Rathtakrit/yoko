import './style.css';
import {
  BlobTracker,
  HitDetector,
  MarkerTrackManager,
  sampleColorRangeFromPatch,
  withHueTolerance,
  type ColorRole,
  type TrackedMarker,
  type TrackerId,
  type ZoneId,
} from './core';
import {
  computeCoverCropRect,
  FrameScanner,
  SCAN_HEIGHT,
  SCAN_WIDTH,
  startFrontCamera,
} from './app/camera';
import { HudController, queryHudElements, type UiMode } from './app/hud';
import { OverlayRenderer, type PickReticle } from './app/overlayRenderer';
import { DatasetRecorder } from './app/recorder';
import { cloneDefaultZones, loadPersistedState, savePersistedState } from './app/storage';
import { ZonesEditor } from './app/zonesEditor';

const video = document.getElementById('camera-video') as HTMLVideoElement;
const stage = document.getElementById('stage') as HTMLElement;
const overlayCanvas = document.getElementById('overlay-canvas') as HTMLCanvasElement;

const els = queryHudElements();
const hud = new HudController(els);
const scanner = new FrameScanner();
const blobTracker = new BlobTracker();
const trackManager = new MarkerTrackManager();
const hitDetector = new HitDetector();
const overlay = new OverlayRenderer();
const recorder = new DatasetRecorder();

let state = loadPersistedState();
let uiMode: UiMode = 'play';
let activeStream: MediaStream | null = null;
let latestScanImage: ImageData | null = null;
let isStoppingRecording = false;

let latestMarkers: Record<TrackerId, TrackedMarker> = {
  'stick-0': {
    id: 'stick-0',
    role: 'stick',
    visible: false,
    x: 0,
    y: 0,
    prevX: null,
    prevY: null,
    vx: 0,
    vy: 0,
    area: 0,
    lastSeenMs: null,
  },
  'stick-1': {
    id: 'stick-1',
    role: 'stick',
    visible: false,
    x: 0,
    y: 0,
    prevX: null,
    prevY: null,
    vx: 0,
    vy: 0,
    area: 0,
    lastSeenMs: null,
  },
  foot: {
    id: 'foot',
    role: 'foot',
    visible: false,
    x: 0,
    y: 0,
    prevX: null,
    prevY: null,
    vx: 0,
    vy: 0,
    area: 0,
    lastSeenMs: null,
  },
};

const zoneFlashMs: Record<ZoneId, number> = {
  hihat: -Infinity,
  snare: -Infinity,
  kick: -Infinity,
};
let pickReticle: PickReticle | null = null;
let lastVideoTime = -1;
let lastProcessedMs = -Infinity;
let loopsStarted = false;

function persist(): void {
  savePersistedState(state);
}

const zonesEditor = new ZonesEditor(overlayCanvas, {
  getEnabled: () => uiMode === 'zones',
  getZones: () => state.zones,
  onChange: (zones) => {
    state.zones = zones;
  },
  onCommit: (zones) => {
    state.zones = zones;
    persist();
  },
});

function setMode(next: UiMode): void {
  uiMode = next;
  zonesEditor.setEnabled(next === 'zones');
  hud.syncMode(uiMode, state.calibration);
}

function resizeCanvas(): void {
  const rect = stage.getBoundingClientRect();
  overlay.resize(overlayCanvas, rect.width, rect.height);
}

const resizeObserver = new ResizeObserver(resizeCanvas);
resizeObserver.observe(stage);
resizeCanvas();

hud.syncCalibrationSwatches(state.calibration);
hud.syncMode(uiMode, state.calibration);
hud.setRecorderAvailable(false);

els.pickStickBtn.addEventListener('click', () => {
  setMode(uiMode === 'pick-stick' ? 'play' : 'pick-stick');
});

els.pickFootBtn.addEventListener('click', () => {
  setMode(uiMode === 'pick-foot' ? 'play' : 'pick-foot');
});

els.zonesBtn.addEventListener('click', () => {
  setMode(uiMode === 'zones' ? 'play' : 'zones');
});

els.modeDoneBtn.addEventListener('click', () => {
  setMode('play');
});

els.resetCountsBtn.addEventListener('click', () => {
  hud.resetCounts();
  hitDetector.reset();
});

els.dismissToastBtn.addEventListener('click', () => {
  hud.hideRecordingToast();
});

els.modeSecondaryBtn.addEventListener('click', () => {
  if (uiMode === 'pick-stick' || uiMode === 'pick-foot') {
    const role: ColorRole = uiMode === 'pick-stick' ? 'stick' : 'foot';
    state.calibration[role] = null;
    persist();
    hud.syncCalibrationSwatches(state.calibration);
    hud.syncMode(uiMode, state.calibration);
    return;
  }

  if (uiMode === 'zones') {
    state.zones = cloneDefaultZones();
    persist();
  }
});

els.toleranceSlider.addEventListener('input', () => {
  if (uiMode !== 'pick-stick' && uiMode !== 'pick-foot') return;
  const role: ColorRole = uiMode === 'pick-stick' ? 'stick' : 'foot';
  const current = state.calibration[role];
  if (!current) return;
  const tol = Number(els.toleranceSlider.value);
  state.calibration[role] = withHueTolerance(current, tol);
  els.toleranceValue.textContent = `${state.calibration[role]!.hueTolerance}°`;
  persist();
});

els.recBtn.addEventListener('click', () => {
  if (!activeStream || !DatasetRecorder.isSupported() || isStoppingRecording) return;

  if (!recorder.isRecording) {
    hud.hideRecordingToast();
    const rect = stage.getBoundingClientRect();
    const crop = computeCoverCropRect(
      video.videoWidth,
      video.videoHeight,
      rect.width,
      rect.height,
    );
    recorder.start(
      activeStream,
      {
        createdAtIso: new Date().toISOString(),
        scanResolution: { width: SCAN_WIDTH, height: SCAN_HEIGHT },
        videoResolution: { width: video.videoWidth, height: video.videoHeight },
        stageSize: { width: Math.round(rect.width), height: Math.round(rect.height) },
        crop,
      },
      state.calibration,
      state.zones,
    );
    hud.setRecordingState(true, 0);
    return;
  }

  isStoppingRecording = true;
  void recorder
    .stop()
    .then((completed) => {
      hud.setRecordingState(false);
      const sec = (completed.durationMs / 1000).toFixed(1);
      hud.showRecordingReadyToast({
        summary: `Saved ${sec}s · ${completed.frameCount} frames · ${completed.hitCount} hits`,
        videoUrl: completed.videoUrl,
        videoFilename: completed.videoFilename,
        jsonUrl: completed.jsonUrl,
        jsonFilename: completed.jsonFilename,
      });
    })
    .finally(() => {
      isStoppingRecording = false;
    });
});

overlayCanvas.addEventListener('pointerdown', (ev: PointerEvent) => {
  if (uiMode !== 'pick-stick' && uiMode !== 'pick-foot') return;
  if (!latestScanImage) return;

  const rect = overlayCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const nx = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
  const ny = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
  const role: ColorRole = uiMode === 'pick-stick' ? 'stick' : 'foot';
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
  hud.syncCalibrationSwatches(state.calibration);
  hud.syncMode(uiMode, state.calibration);
});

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

  const hits =
    uiMode !== 'zones'
      ? hitDetector.process(latestMarkers, state.zones, nowMs)
      : [];

  for (const hit of hits) {
    zoneFlashMs[hit.zone] = hit.timestampMs;
    hud.registerHit(hit);
    recorder.recordHit(hit);
  }

  const elapsed = performance.now() - start;
  recorder.recordFrame(nowMs, elapsed, latestMarkers);
  hud.recordFramePerf(nowMs, elapsed);
}

function startLoops(): void {
  if (loopsStarted) return;
  loopsStarted = true;

  const rvfcVideo = video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: (now: number) => void) => number;
  };

  if (typeof rvfcVideo.requestVideoFrameCallback === 'function') {
    const onVideoFrame = (now: number) => {
      processVideoFrame(now);
      rvfcVideo.requestVideoFrameCallback?.(onVideoFrame);
    };
    rvfcVideo.requestVideoFrameCallback(onVideoFrame);
  }

  const renderTick = (now: number) => {
    if (
      typeof rvfcVideo.requestVideoFrameCallback !== 'function' &&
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

    overlay.render(overlayCanvas, {
      zones: state.zones,
      zoneFlashMs,
      markers: latestMarkers,
      calibration: state.calibration,
      editZones: uiMode === 'zones',
      activeEditZoneId: zonesEditor.activeZoneId,
      pickReticle,
      nowMs: now,
    });
    requestAnimationFrame(renderTick);
  };
  requestAnimationFrame(renderTick);
}

async function initCamera(): Promise<void> {
  const result = await startFrontCamera(video);
  if (!result.ok) {
    activeStream = null;
    hud.setRecorderAvailable(false);
    hud.showCameraError(result.title, result.message);
    return;
  }
  activeStream = result.stream;
  hud.markCameraStarted(performance.now());
  hud.setRecorderAvailable(DatasetRecorder.isSupported());
  startLoops();
}

els.retryCameraBtn.addEventListener('click', () => {
  void initCamera();
});

void initCamera();
