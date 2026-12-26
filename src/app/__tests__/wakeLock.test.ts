import { afterEach, expect, it, vi } from 'vitest';
import { ScreenWakeLock } from '../wakeLock';

afterEach(() => vi.unstubAllGlobals());

it('holds one screen lock while playing, reacquires on return and releases on stop', async () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
  const release = vi.fn(async () => {});
  const request = vi.fn(async () => ({ release, released: false }) as unknown as WakeLockSentinel);
  const wake = new ScreenWakeLock({ request });
  await Promise.all([wake.update(true), wake.update(true)]);
  expect(request).toHaveBeenCalledExactlyOnceWith('screen');
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(release).toHaveBeenCalledOnce();
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  await wake.update(true);
  expect(request).toHaveBeenCalledTimes(2);
  await wake.update(false);
  expect(release).toHaveBeenCalledTimes(2);
});

it('releases a late grant and tolerates denial', async () => {
  vi.stubGlobal('document', new EventTarget());
  const release = vi.fn(async () => {});
  const request = vi.fn(async () => ({ release }) as unknown as WakeLockSentinel);
  const wake = new ScreenWakeLock({ request });
  await Promise.all([wake.update(true), wake.update(false)]);
  expect(release).toHaveBeenCalledOnce();
  request.mockRejectedValueOnce(new Error('Power saving'));
  await wake.update(true);
});
