import {
  BlobTracker,
  DEFAULT_KICK_CONFIG,
  DEFAULT_ZONES,
  HitDetector,
  KickMotionDetector,
  MarkerTrackManager,
  sampleColorRangeFromPatch,
  type BlobDetectionResult,
  type HitEvent,
  type ZoneId,
} from '../core';

export const SCAN = { width: 160, height: 120 };

export interface TipReport {
  shown: boolean;
  x: number;
  y: number;
}

export interface PlayedHit {
  zone: ZoneId;
  /** When the drum sound starts, on the same clock as the frames. */
  soundMs: number;
  /** Strike speed the detector measured. */
  speed: number;
}

export interface Pipeline {
  calibrate(rgba: Uint8ClampedArray, x: number, y: number): void;
  frame(rgba: Uint8ClampedArray, nowMs: number): { tips: readonly TipReport[]; hits: readonly PlayedHit[] };
}

/** Runs the shipped tracking code in the same order as `processVideoFrame` in `src/main.ts`. */
export function createPipeline(onDetect?: (found: BlobDetectionResult, nowMs: number) => void): Pipeline {
  const blobs = new BlobTracker();
  const tracks = new MarkerTrackManager();
  const detector = new HitDetector();
  const kick = new KickMotionDetector();
  const calibration: Parameters<BlobTracker['detect']>[3] = { stick: null, foot: null };
  const { width, height } = SCAN;

  return {
    calibrate(rgba, x, y) {
      calibration.stick = sampleColorRangeFromPatch(rgba, width, height, x, y, 3, 18);
    },
    frame(rgba, nowMs) {
      const found = blobs.detect(rgba, width, height, calibration);
      onDetect?.(found, nowMs);
      const markers = tracks.update(found, nowMs);
      const hits: HitEvent[] = detector.process(markers, DEFAULT_ZONES, nowMs, { enableColorKick: false });
      const motion = kick.process(rgba, width, height, DEFAULT_ZONES.kick, DEFAULT_KICK_CONFIG, nowMs, blobs.getMask());
      if (motion.hit) hits.push(motion.hit);
      return {
        tips: [markers['stick-0'], markers['stick-1']].map((m) => ({ shown: m.visible || m.predicted, x: m.x, y: m.y })),
        hits: hits.map((h) => ({ zone: h.zone, soundMs: h.soundMs, speed: h.vy })),
      };
    },
  };
}
