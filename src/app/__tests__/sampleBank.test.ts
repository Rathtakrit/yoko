import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SampleBank } from '../sampleBank';

const fetchSample = vi.fn<(url: string) => Promise<Response>>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchSample);
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = () => Promise.resolve(this.createBuffer());
      createBuffer = () => ({
        sampleRate: 48000,
        getChannelData: () => new Float32Array(20000),
        copyToChannel: () => {},
      });
    },
  );
  fetchSample.mockReset().mockImplementation(async () => new Response(new Uint8Array(4)));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SampleBank', () => {
  it('downloads every drum once, even when asked again', async () => {
    const bank = new SampleBank();
    await Promise.all([bank.load(), bank.load()]);
    await bank.load();
    expect(fetchSample).toHaveBeenCalledTimes(3);
    expect(bank.get('snare')).not.toBeNull();
    expect(bank.get('openHihat')).not.toBeNull();
  });

  it('keeps the drums that loaded and retries only the missing one', async () => {
    fetchSample.mockImplementation(async (url) =>
      url.includes('kick') ? new Response(null, { status: 503 }) : new Response(new Uint8Array(4)),
    );
    const bank = new SampleBank();
    await bank.load();
    expect(bank.get('hihat')).not.toBeNull();
    expect(bank.get('kick')).toBeNull();
    expect(fetchSample).toHaveBeenCalledTimes(3);

    fetchSample.mockImplementation(async () => new Response(new Uint8Array(4)));
    vi.advanceTimersByTime(2500);
    expect(bank.get('kick')).toBeNull();
    await bank.load();
    expect(fetchSample).toHaveBeenCalledTimes(4);
    expect(bank.get('kick')).not.toBeNull();
  });
});
