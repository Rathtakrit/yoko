import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraSession, cameraHelp, classifyCameraError, type CameraState } from '../camera';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture() {
  const track = Object.assign(new EventTarget(), { stop: vi.fn(), readyState: 'live', muted: false });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const video = Object.assign(new EventTarget(), { play: vi.fn(async () => {}), paused: false });
  const devices = Object.assign(new EventTarget(), { getUserMedia: vi.fn(async () => stream) });
  const permission = Object.assign(new EventTarget(), { state: 'prompt' });
  vi.stubGlobal('navigator', { mediaDevices: devices, permissions: { query: async () => permission } });
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('window', { setTimeout, clearTimeout, isSecureContext: true });
  const states: CameraState[] = [];
  const session = new CameraSession(video as unknown as HTMLVideoElement, (state) => states.push(state));
  return { track, stream, video, devices, session, permission, states };
}

describe('camera lifecycle', () => {
  it('starts once and ignores old track events after stop', async () => {
    const { session, track, devices, states } = fixture();
    await Promise.all([session.start(), session.start()]);
    await session.start();
    expect(devices.getUserMedia).toHaveBeenCalledOnce();
    expect(states.map((state) => state.phase)).toEqual(['requesting', 'warming', 'live']);
    session.stop();
    track.dispatchEvent(new Event('ended'));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(states.at(-1)?.phase).toBe('idle');
  });

  it('waits for the player to answer the permission prompt', async () => {
    vi.useFakeTimers();
    const { session, devices, stream, states } = fixture();
    await vi.advanceTimersByTimeAsync(0);
    let resolve!: (value: typeof stream) => void;
    devices.getUserMedia.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const pending = session.start();
    vi.advanceTimersByTime(60_000);
    expect(states.at(-1)?.phase).toBe('requesting');
    resolve(stream);
    await pending;
    expect(states.at(-1)?.phase).toBe('live');
  });

  it('disposes of a late stream without replacing the retry', async () => {
    vi.useFakeTimers();
    const { session, devices, stream, states, permission } = fixture();
    permission.state = 'granted';
    let resolve!: (value: typeof stream) => void;
    devices.getUserMedia.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const pending = session.start();
    vi.advanceTimersByTime(10_000);
    expect(states.at(-1)).toEqual({ phase: 'error', kind: 'timeout' });
    await session.start();
    const stop = vi.fn();
    const oldTrack = Object.assign(new EventTarget(), { stop, readyState: 'live', muted: false });
    resolve({ ...stream, getTracks: () => [oldTrack] });
    await pending;
    expect(stop).toHaveBeenCalledOnce();
    expect(session.stream).toBe(stream);
  });

  it('times out a hung player and cleans up the attached stream', async () => {
    vi.useFakeTimers();
    const { session, states, video, track } = fixture();
    video.play.mockReturnValueOnce(new Promise(() => {}));
    void session.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(states.at(-1)).toEqual({ phase: 'error', kind: 'timeout' });
    expect(track.stop).toHaveBeenCalledOnce();
    expect(session.stream).toBeNull();
  });

  it('restarts on a permission grant only after a failed request', async () => {
    const { session, devices, permission, states } = fixture();
    devices.getUserMedia.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
    await session.start();
    expect(states.at(-1)).toEqual({ phase: 'error', kind: 'permission-denied' });
    permission.state = 'granted';
    permission.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(session.stream).toBeTruthy());
    session.stop();
    permission.dispatchEvent(new Event('change'));
    expect(devices.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('allows a single retry after mute or disconnect', async () => {
    const { session, states, track } = fixture();
    await session.start();
    track.dispatchEvent(new Event('mute'));
    expect(states.at(-1)?.phase).toBe('interrupted');
    await session.start();
    track.dispatchEvent(new Event('ended'));
    expect(states.at(-1)).toEqual({ phase: 'error', kind: 'disconnected' });
    expect(track.stop).toHaveBeenCalledTimes(2);
  });
});

describe('camera guidance', () => {
  it.each([
    ['NotAllowedError', 'Permission denied', 'permission-denied'],
    ['NotAllowedError', 'Permission dismissed', 'dismissed'],
    ['NotFoundError', '', 'not-found'],
    ['NotReadableError', '', 'in-use'],
    ['AbortError', '', 'disconnected'],
    ['Other', '', 'unknown'],
  ])('classifies %s %s', (name, message, kind) => {
    expect(classifyCameraError(new DOMException(message, name))).toBe(kind);
  });

  it('handles blocked embedded browsers and platform settings', () => {
    expect(classifyCameraError({ name: 'NotAllowedError' }, undefined, 'Instagram')).toBe('in-app');
    expect(cameraHelp('in-app', 'android')[1]).toContain('Chrome');
    expect(cameraHelp('permission-denied', 'ios-app')[1]).toContain('YOKO');
    expect(cameraHelp('permission-denied', 'ios')[1]).toContain('Safari');
  });
});
