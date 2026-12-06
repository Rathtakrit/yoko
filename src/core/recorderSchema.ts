import {
  DEFAULT_HH_PEDAL_ZONE,
  DEFAULT_HIHAT_PEDAL_CONFIG,
  DEFAULT_KICK_CONFIG,
  type CalibrationConfig,
  type ColorTrackerId,
  type HiHatPedalConfig,
  type HitEvent,
  type HitZone,
  type KickConfig,
  type PedalZone,
  type TrackedMarker,
  type TrackerId,
  type ZoneId,
} from './types';

export interface RecordingCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface RecordedStickPoint {
  id: 'stick-0' | 'stick-1';
  visible: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  area: number;
}

export interface RecordedFootPoint {
  visible: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  area: number;
}

export interface RecordedFrame {
  index: number;
  tMs: number;
  processMs: number;
  sticks: RecordedStickPoint[];
  foot: RecordedFootPoint;
}

export interface RecordedHit {
  id: number;
  tMs: number;
  zone: ZoneId;
  tracker: TrackerId;
  x: number;
  y: number;
  vy: number;
  velocity: number;
  openness?: number;
}

export interface RecordingMetadata {
  version: 1;
  buildVersion: string;
  createdAtIso: string;
  videoFilename: string;
  mimeType: string;
  mirrored: true;
  scanResolution: { width: number; height: number };
  videoResolution: { width: number; height: number };
  stageSize: { width: number; height: number };
  crop: RecordingCropRect;
  durationMs: number;
  frameCount: number;
  hitCount: number;
  avgFps: number;
}

export interface RecordingExport {
  metadata: RecordingMetadata;
  calibration: CalibrationConfig;
  kick: KickConfig;
  hhPedal?: HiHatPedalConfig;
  zones: Record<ZoneId, HitZone>;
  hhPedalZone?: PedalZone;
  frames: RecordedFrame[];
  hits: RecordedHit[];
}

export interface RecordingMetadataInit {
  buildVersion?: string;
  createdAtIso: string;
  scanResolution: { width: number; height: number };
  videoResolution: { width: number; height: number };
  stageSize: { width: number; height: number };
  crop: RecordingCropRect;
}

const SAFARI_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const;

const DESKTOP_MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
] as const;

export function selectRecorderMimeType(
  isSupported: (mime: string) => boolean,
  preferMp4: boolean,
): { mimeType: string; extension: 'mp4' | 'webm' } {
  const candidates = preferMp4 ? SAFARI_MIME_CANDIDATES : DESKTOP_MIME_CANDIDATES;
  for (const mime of candidates) {
    if (isSupported(mime)) {
      return {
        mimeType: mime,
        extension: mime.startsWith('video/mp4') ? 'mp4' : 'webm',
      };
    }
  }
  return {
    mimeType: '',
    extension: preferMp4 ? 'mp4' : 'webm',
  };
}

export function buildRecordingFilename(prefix: string, date: Date, ext: string): string {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `${prefix}-${y}${m}${d}-${hh}${mm}${ss}.${ext}`;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function cloneCalibration(cal: CalibrationConfig): CalibrationConfig {
  return {
    stick: cal.stick ? { ...cal.stick } : null,
    foot: cal.foot ? { ...cal.foot } : null,
  };
}

function cloneZones(zones: Record<ZoneId, HitZone>): Record<ZoneId, HitZone> {
  return {
    hihat: { ...zones.hihat },
    snare: { ...zones.snare },
    kick: { ...zones.kick },
  };
}

export class RecordingSessionBuilder {
  private startNowMs = 0;
  private metaInit: RecordingMetadataInit | null = null;
  private calibration: CalibrationConfig = { stick: null, foot: null };
  private kick: KickConfig = { ...DEFAULT_KICK_CONFIG };
  private hhPedal: HiHatPedalConfig = { ...DEFAULT_HIHAT_PEDAL_CONFIG };
  private zones: Record<ZoneId, HitZone> | null = null;
  private hhPedalZone: PedalZone = { ...DEFAULT_HH_PEDAL_ZONE };
  private frames: RecordedFrame[] = [];
  private hits: RecordedHit[] = [];

  start(
    startNowMs: number,
    metaInit: RecordingMetadataInit,
    calibration: CalibrationConfig,
    zones: Record<ZoneId, HitZone>,
    kick: KickConfig = DEFAULT_KICK_CONFIG,
    hhPedal: HiHatPedalConfig = DEFAULT_HIHAT_PEDAL_CONFIG,
    hhPedalZone: PedalZone = DEFAULT_HH_PEDAL_ZONE,
  ): void {
    this.startNowMs = startNowMs;
    this.metaInit = {
      ...metaInit,
      scanResolution: { ...metaInit.scanResolution },
      videoResolution: { ...metaInit.videoResolution },
      stageSize: { ...metaInit.stageSize },
      crop: { ...metaInit.crop },
    };
    this.calibration = cloneCalibration(calibration);
    this.kick = { ...kick };
    this.hhPedal = { ...hhPedal };
    this.zones = cloneZones(zones);
    this.hhPedalZone = { ...hhPedalZone };
    this.frames = [];
    this.hits = [];
  }

  setStartAnchor(startNowMs: number): void {
    this.startNowMs = startNowMs;
  }

  addFrame(
    nowMs: number,
    processMs: number,
    markers: Record<ColorTrackerId, TrackedMarker>,
  ): void {
    if (!this.metaInit) return;
    const tMs = Math.max(0, round2(nowMs - this.startNowMs));
    const s0 = markers['stick-0'];
    const s1 = markers['stick-1'];
    const foot = markers.foot;

    this.frames.push({
      index: this.frames.length,
      tMs,
      processMs: round2(processMs),
      sticks: [
        {
          id: 'stick-0',
          visible: s0.visible,
          x: round4(s0.x),
          y: round4(s0.y),
          vx: round4(s0.vx),
          vy: round4(s0.vy),
          area: s0.area,
        },
        {
          id: 'stick-1',
          visible: s1.visible,
          x: round4(s1.x),
          y: round4(s1.y),
          vx: round4(s1.vx),
          vy: round4(s1.vy),
          area: s1.area,
        },
      ],
      foot: {
        visible: foot.visible,
        x: round4(foot.x),
        y: round4(foot.y),
        vx: round4(foot.vx),
        vy: round4(foot.vy),
        area: foot.area,
      },
    });
  }

  addHit(hit: HitEvent): void {
    if (!this.metaInit) return;
    const recorded: RecordedHit = {
      id: hit.id,
      tMs: Math.max(0, round2(hit.timestampMs - this.startNowMs)),
      zone: hit.zone,
      tracker: hit.tracker,
      x: round4(hit.x),
      y: round4(hit.y),
      vy: round4(hit.vy),
      velocity: round4(hit.velocity),
    };
    if (hit.openness !== undefined) {
      recorded.openness = round4(hit.openness);
    }
    this.hits.push(recorded);
  }

  get frameCount(): number {
    return this.frames.length;
  }

  get hitCount(): number {
    return this.hits.length;
  }

  finish(endNowMs: number, mimeType: string, videoFilename: string): RecordingExport {
    if (!this.metaInit || !this.zones) {
      throw new Error('RecordingSessionBuilder.finish called before start()');
    }

    const durationMs = Math.max(0, round2(endNowMs - this.startNowMs));
    const avgFps = durationMs > 0 ? round2((this.frames.length * 1000) / durationMs) : 0;

    return {
      metadata: {
        version: 1,
        buildVersion: this.metaInit.buildVersion ?? 'dev',
        createdAtIso: this.metaInit.createdAtIso,
        videoFilename,
        mimeType,
        mirrored: true,
        scanResolution: this.metaInit.scanResolution,
        videoResolution: this.metaInit.videoResolution,
        stageSize: this.metaInit.stageSize,
        crop: this.metaInit.crop,
        durationMs,
        frameCount: this.frames.length,
        hitCount: this.hits.length,
        avgFps,
      },
      calibration: this.calibration,
      kick: this.kick,
      hhPedal: this.hhPedal,
      zones: this.zones,
      hhPedalZone: this.hhPedalZone,
      frames: this.frames,
      hits: this.hits,
    };
  }
}
