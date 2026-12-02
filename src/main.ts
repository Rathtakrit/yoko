import './style.css';
import { FrameScanner, startFrontCamera } from './app/camera';

const video = document.getElementById('camera-video') as HTMLVideoElement;
const stage = document.getElementById('stage') as HTMLElement;
const perfHud = document.getElementById('perf-hud') as HTMLElement;
const cameraError = document.getElementById('camera-error') as HTMLElement;
const cameraErrorTitle = document.getElementById('camera-error-title') as HTMLElement;
const cameraErrorMessage = document.getElementById('camera-error-message') as HTMLElement;
const retryCameraBtn = document.getElementById('retry-camera-btn') as HTMLButtonElement;

const scanner = new FrameScanner();
const frameTimes: number[] = [];
let cameraReadyAtMs: number | null = null;
let lastVideoTime = -1;

function showCameraError(title: string, message: string): void {
  cameraErrorTitle.textContent = title;
  cameraErrorMessage.textContent = message;
  cameraError.classList.remove('hidden');
}

function hideCameraError(): void {
  cameraError.classList.add('hidden');
}

function recordFpsSample(nowMs: number, processMs: number): void {
  frameTimes.push(nowMs);
  while (frameTimes.length > 0 && nowMs - frameTimes[0] > 1000) {
    frameTimes.shift();
  }
  const fps = frameTimes.length;
  perfHud.textContent = `${fps} fps · ${processMs.toFixed(1)} ms`;
  const lowFps = cameraReadyAtMs !== null && nowMs - cameraReadyAtMs > 1000 && fps < 25;
  perfHud.classList.toggle('is-low-fps', lowFps);
}

function processFrame(nowMs: number): void {
  const start = performance.now();
  const rect = stage.getBoundingClientRect();
  scanner.captureMirroredFrame(video, rect.width, rect.height);
  const elapsed = performance.now() - start;
  recordFpsSample(nowMs, elapsed);
}

function startFrameLoop(): void {
  const rvfcVideo = video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: (now: number) => void) => number;
  };

  if (typeof rvfcVideo.requestVideoFrameCallback === 'function') {
    const onVideoFrame = (now: number) => {
      processFrame(now);
      rvfcVideo.requestVideoFrameCallback?.(onVideoFrame);
    };
    rvfcVideo.requestVideoFrameCallback(onVideoFrame);
    return;
  }

  const tick = (now: number) => {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      processFrame(now);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function initCamera(): Promise<void> {
  hideCameraError();
  const result = await startFrontCamera(video);
  if (!result.ok) {
    showCameraError(result.title, result.message);
    return;
  }
  cameraReadyAtMs = performance.now();
  startFrameLoop();
}

retryCameraBtn.addEventListener('click', () => {
  void initCamera();
});

void initCamera();
