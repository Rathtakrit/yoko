import { describe, expect, it } from 'vitest';
import {
  buildRecordingFilename,
  RecordingSessionBuilder,
  selectRecorderMimeType,
} from '../recorderSchema';
import {
  DEFAULT_HH_PEDAL_ZONE,
  DEFAULT_HIHAT_PEDAL_CONFIG,
  DEFAULT_ZONES,
} from '../types';

describe('recorderSchema', () => {
  it('selects video/mp4 on Safari when supported and video/webm on desktop', () => {
    const safariChoice = selectRecorderMimeType(
      (mime) => mime === 'video/mp4' || mime === 'video/webm',
      true,
    );
    expect(safariChoice).toEqual({ mimeType: 'video/mp4', extension: 'mp4' });

    const desktopChoice = selectRecorderMimeType(
      (mime) => mime === 'video/webm;codecs=vp9' || mime === 'video/mp4',
      false,
    );
    expect(desktopChoice).toEqual({
      mimeType: 'video/webm;codecs=vp9',
      extension: 'webm',
    });

    const fallbackChoice = selectRecorderMimeType(() => false, true);
    expect(fallbackChoice).toEqual({ mimeType: '', extension: 'mp4' });
  });

  it('builds consistent filenames and synced JSON export payloads', () => {
    const filename = buildRecordingFilename('yoko', new Date(2026, 11, 2, 13, 45, 9), 'mp4');
    expect(filename).toBe('yoko-20261202-134509.mp4');

    const builder = new RecordingSessionBuilder();
    builder.start(
      1000,
      {
        buildVersion: 'v0.2.0 (abc1234)',
        createdAtIso: '2026-12-02T06:45:09.000Z',
        scanResolution: { width: 160, height: 120 },
        videoResolution: { width: 720, height: 1280 },
        stageSize: { width: 390, height: 640 },
        crop: { sx: 0, sy: 0, sw: 720, sh: 1280 },
      },
      { stick: null, foot: null },
      DEFAULT_ZONES,
      { mode: 'stomp', sensitivity: 6 },
    );

    builder.addFrame(1016.5, 0.55, {
      'stick-0': {
        id: 'stick-0',
        role: 'stick',
        visible: true,
        x: 0.25,
        y: 0.22,
        prevX: 0.25,
        prevY: 0.1,
        vx: 0,
        vy: 7.2,
        area: 28,
        lastSeenMs: 1016.5,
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
    });

    builder.addHit({
      id: 1,
      zone: 'hihat',
      tracker: 'stick-0',
      timestampMs: 1016.5,
      x: 0.25,
      y: 0.22,
      vy: 7.2,
      velocity: 0.78,
      openness: 0.65,
    });

    builder.addHit({
      id: 2,
      zone: 'snare',
      tracker: 'stick-1',
      timestampMs: 1200,
      x: 0.74,
      y: 0.22,
      vy: 3.1,
      velocity: 0.42,
    });

    const exported = builder.finish(2000, 'video/mp4', 'yoko-20261202-134509.mp4');
    expect(exported.metadata.buildVersion).toBe('v0.2.0 (abc1234)');
    expect(exported.kick).toEqual({ mode: 'stomp', sensitivity: 6 });
    expect(exported.hhPedal).toEqual(DEFAULT_HIHAT_PEDAL_CONFIG);
    expect(exported.hhPedalZone).toEqual(DEFAULT_HH_PEDAL_ZONE);
    expect(exported.metadata.durationMs).toBe(1000);
    expect(exported.metadata.frameCount).toBe(1);
    expect(exported.metadata.hitCount).toBe(2);
    expect(exported.metadata.avgFps).toBe(1);
    expect(exported.frames[0].tMs).toBe(16.5);
    expect(exported.hits[0].tMs).toBe(16.5);
    expect(exported.hits[0].zone).toBe('hihat');
    expect(exported.hits[0].velocity).toBe(0.78);
    expect(exported.hits[0].openness).toBe(0.65);
    expect(exported.hits[1].zone).toBe('snare');
    expect(exported.hits[1].velocity).toBe(0.42);
    expect(exported.hits[1].openness).toBeUndefined();
  });

  it('preserves explicit hhPedal config and hhPedalZone when provided to start()', () => {
    const builder = new RecordingSessionBuilder();
    const customPedal = { enabled: false, sensitivity: 8 };
    const customPedalZone = {
      id: 'hhPedal' as const,
      label: 'HH PEDAL',
      x: 0.08,
      y: 0.66,
      width: 0.34,
      height: 0.22,
    };

    builder.start(
      0,
      {
        createdAtIso: '2026-12-06T12:00:00.000Z',
        scanResolution: { width: 160, height: 120 },
        videoResolution: { width: 720, height: 1280 },
        stageSize: { width: 390, height: 640 },
        crop: { sx: 0, sy: 0, sw: 720, sh: 1280 },
      },
      { stick: null, foot: null },
      DEFAULT_ZONES,
      { mode: 'stomp', sensitivity: 5 },
      customPedal,
      customPedalZone,
    );

    const exported = builder.finish(500, 'video/webm', 'yoko-test.webm');
    expect(exported.hhPedal).toEqual(customPedal);
    expect(exported.hhPedalZone).toEqual(customPedalZone);
  });
});
