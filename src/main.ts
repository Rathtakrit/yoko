import './style.css';
import {
  BlobTracker,
  MarkerTrackManager,
  sampleColorRangeFromPatch,
  withHueTolerance,
  type ColorRole,
  type TrackedMarker,
  type TrackerId,
  type ZoneId,
} from './core';
import { FrameScanner, startFrontCamera } from './app/camera';
import { HudController, queryHudElements, type UiMode } from './app/hud';
import { OverlayRenderer, type PickReticle } from './app/overlayRenderer';
import { loadPersistedState, savePersistedState } from './app/storage';

const video = document.getElementById('camera-video') as HTMLVideoElement;
const stage = document.getElementById('stage') as HTMLElement;
const overlayCanvas = document.getElementById('overlay-canvas') as HTMLCanvasElement;

const hud = new HudController(queryHudElements());
const els = queryHudElements();
const scanner = new FrameScanner();
const blobTracker = new BlobTracker();
const trackManager = new MarkerTrackManager();
const overlay = new OverlayRenderer();

let state = loadPersistedState();
let uiMode: UiMode = 'play';
let latestScanImage: ImageData | null = null;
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
let loopsStarted = false;

function persist(): void {
  savePersistedState(state);
}

function setMode(next: UiMode): void {
  uiMode = next;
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

els.pickStickBtn.addEventListener('click', () => {
  setMode(uiMode === 'pick-stick' ? 'play' : 'pick-stick');
});

els.pickFootBtn.addEventListener('click', () => {
  setMode(uiMode === 'pick-foot' ? 'play' : 'pick-foot');
});

els.modeDoneBtn.addEventListener('click', () => {
  setMode('play');
});

els.modeSecondaryBtn.addEventListener('click', () => {
  if (uiMode === 'pick-stick' || uiMode === 'pick-foot') {
    const role: ColorRole = uiMode === 'pick-stick' ? 'stick' : 'foot';
    state.calibration[role] = null;
    persist();
    hud.syncCalibrationSwatches(state.calibration);
    hud.syncMode(uiMode, state.calibration);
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

  latestScanImage = captured.imageData;
  const detection = blobTracker.detect(
    captured.imageData.data,
    captured.imageData.width,
    captured.imageData.height,
    state.calibration,
  );
  latestMarkers = trackManager.update(detection, nowMs);
  const elapsed = performance.now() - start;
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
      video.currentTime !== lastVideoTime
    ) {
      lastVideoTime = video.currentTime;
      processVideoFrame(now);
    }

    overlay.render(overlayCanvas, {
      zones: state.zones,
      zoneFlashMs,
      markers: latestMarkers,
      calibration: state.calibration,
      editZones: false,
      activeEditZoneId: null,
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
    hud.showCameraError(result.title, result.message);
    return;
  }
  hud.markCameraStarted(performance.now());
  startLoops();
}

els.retryCameraBtn.addEventListener('click', () => {
  void initCamera();
});

void initCamera();
