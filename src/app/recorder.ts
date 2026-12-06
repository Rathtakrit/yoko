import {
  buildRecordingFilename,
  RecordingSessionBuilder,
  selectRecorderMimeType,
  type CalibrationConfig,
  type ColorTrackerId,
  type HiHatPedalConfig,
  type HitEvent,
  type HitZone,
  type KickConfig,
  type PedalZone,
  type RecordingMetadataInit,
  type TrackedMarker,
  type ZoneId,
} from '../core';

export interface CompletedRecording {
  videoBlob: Blob;
  jsonBlob: Blob;
  videoUrl: string;
  jsonUrl: string;
  videoFilename: string;
  jsonFilename: string;
  frameCount: number;
  hitCount: number;
  durationMs: number;
}

function isSafariOrIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/i.test(ua) || /^((?!chrome|android).)*safari/i.test(ua);
}

function triggerDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export class DatasetRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private builder = new RecordingSessionBuilder();
  private startedAtDate = new Date();
  private startedAtMs = 0;
  private requestedMimeType = '';
  private preferMp4 = false;
  private activeUrls: string[] = [];
  private stopPromise: Promise<CompletedRecording> | null = null;

  static isSupported(): boolean {
    return typeof MediaRecorder !== 'undefined';
  }

  get isRecording(): boolean {
    return this.mediaRecorder !== null && this.mediaRecorder.state === 'recording';
  }

  elapsedMs(nowMs: number): number {
    return this.isRecording ? Math.max(0, nowMs - this.startedAtMs) : 0;
  }

  disposeUrls(): void {
    for (const url of this.activeUrls) {
      URL.revokeObjectURL(url);
    }
    this.activeUrls = [];
  }

  start(
    stream: MediaStream,
    metaInit: RecordingMetadataInit,
    calibration: CalibrationConfig,
    zones: Record<ZoneId, HitZone>,
    kick: KickConfig,
    hhPedal?: HiHatPedalConfig,
    hhPedalZone?: PedalZone,
  ): void {
    if (!DatasetRecorder.isSupported()) {
      throw new Error('MediaRecorder is not supported in this browser');
    }
    if (this.mediaRecorder) {
      throw new Error('Recording already active');
    }

    this.preferMp4 = isSafariOrIos();
    const isMimeSupported =
      typeof MediaRecorder.isTypeSupported === 'function'
        ? (mime: string) => MediaRecorder.isTypeSupported(mime)
        : () => false;

    const picked = selectRecorderMimeType(isMimeSupported, this.preferMp4);
    this.requestedMimeType = picked.mimeType;
    this.chunks = [];
    this.startedAtDate = new Date();
    this.startedAtMs = performance.now();

    const recorder = picked.mimeType
      ? new MediaRecorder(stream, { mimeType: picked.mimeType })
      : new MediaRecorder(stream);

    this.builder.start(
      this.startedAtMs,
      metaInit,
      calibration,
      zones,
      kick,
      hhPedal,
      hhPedalZone,
    );

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    recorder.onstart = () => {
      if (this.builder.frameCount === 0 && this.builder.hitCount === 0) {
        this.startedAtMs = performance.now();
        this.builder.setStartAnchor(this.startedAtMs);
      }
    };

    this.mediaRecorder = recorder;
    recorder.start(250);
  }

  recordFrame(
    nowMs: number,
    processMs: number,
    markers: Record<ColorTrackerId, TrackedMarker>,
  ): void {
    if (!this.isRecording) return;
    this.builder.addFrame(nowMs, processMs, markers);
  }

  recordHit(hit: HitEvent): void {
    if (!this.isRecording) return;
    this.builder.addHit(hit);
  }

  stop(): Promise<CompletedRecording> {
    if (this.stopPromise) return this.stopPromise;
    const recorder = this.mediaRecorder;
    if (!recorder) {
      return Promise.reject(new Error('No active recording to stop'));
    }

    const finishRecording = (): CompletedRecording => {
      const endMs = performance.now();
      const resolvedMime =
        recorder.mimeType ||
        this.requestedMimeType ||
        (this.preferMp4 ? 'video/mp4' : 'video/webm');
      const ext = resolvedMime.includes('mp4') ? 'mp4' : 'webm';
      const videoFilename = buildRecordingFilename('yoko', this.startedAtDate, ext);
      const jsonFilename = buildRecordingFilename('yoko', this.startedAtDate, 'json');

      const exported = this.builder.finish(endMs, resolvedMime, videoFilename);
      const videoBlob = new Blob(this.chunks, { type: resolvedMime });
      const jsonBlob = new Blob([JSON.stringify(exported, null, 2)], {
        type: 'application/json',
      });

      this.disposeUrls();
      const videoUrl = URL.createObjectURL(videoBlob);
      const jsonUrl = URL.createObjectURL(jsonBlob);
      this.activeUrls.push(videoUrl, jsonUrl);

      this.mediaRecorder = null;
      this.chunks = [];
      this.stopPromise = null;

      triggerDownload(jsonUrl, jsonFilename);
      window.setTimeout(() => {
        triggerDownload(videoUrl, videoFilename);
      }, 250);

      return {
        videoBlob,
        jsonBlob,
        videoUrl,
        jsonUrl,
        videoFilename,
        jsonFilename,
        frameCount: exported.metadata.frameCount,
        hitCount: exported.metadata.hitCount,
        durationMs: exported.metadata.durationMs,
      };
    };

    if (recorder.state === 'inactive') {
      return Promise.resolve(finishRecording());
    }

    this.stopPromise = new Promise<CompletedRecording>((resolve) => {
      recorder.onstop = () => {
        resolve(finishRecording());
      };
      recorder.onerror = () => {
        resolve(finishRecording());
      };
      recorder.stop();
    });

    return this.stopPromise;
  }
}
