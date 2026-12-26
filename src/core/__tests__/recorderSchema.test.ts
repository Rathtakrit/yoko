import { describe, expect, it } from 'vitest';
import {
  buildRecordingFilename,
  RecordingSessionBuilder,
  selectRecorderMimeType,
} from '../recorderSchema';
import { DEFAULT_ZONES } from '../types';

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
        predicted: false,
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
        predicted: false,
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
        predicted: false,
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
      soundMs: 1016.5,
      x: 0.25,
      y: 0.22,
      vy: 7.2,
    });

    const exported = builder.finish(2000, 'video/mp4', 'yoko-20261202-134509.mp4');
    expect(exported.metadata.buildVersion).toBe('v0.2.0 (abc1234)');
    expect(exported.kick).toEqual({ mode: 'stomp', sensitivity: 6 });
    expect(exported.metadata.durationMs).toBe(1000);
    expect(exported.metadata.frameCount).toBe(1);
    expect(exported.metadata.hitCount).toBe(1);
    expect(exported.metadata.avgFps).toBe(1);
    expect(exported.frames[0].tMs).toBe(16.5);
    expect(exported.hits[0].tMs).toBe(16.5);
    expect(exported.hits[0].zone).toBe('hihat');
  });
});
