import { describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from '../serviceWorker';

function createMockWindow() {
  const listeners = new Map<string, Array<() => void>>();
  return {
    addEventListener: vi.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      const list = listeners.get(type) ?? [];
      list.push(() => {
        if (typeof cb === 'function') cb(new Event(type));
      });
      listeners.set(type, list);
    }),
    fire(type: string) {
      for (const fn of listeners.get(type) ?? []) fn();
    },
  };
}

describe('registerServiceWorker', () => {
  it('does nothing outside production builds', () => {
    const register = vi.fn(() => Promise.resolve({} as ServiceWorkerRegistration));
    const win = createMockWindow();

    registerServiceWorker({
      isProd: false,
      nav: { serviceWorker: { register } as unknown as ServiceWorkerContainer },
      win: win as unknown as Window,
      doc: { readyState: 'complete' } as Document,
    });

    expect(register).not.toHaveBeenCalled();
    expect(win.addEventListener).not.toHaveBeenCalled();
  });

  it('defers registration until window load when document is not yet complete', () => {
    const register = vi.fn(() => Promise.resolve({} as ServiceWorkerRegistration));
    const win = createMockWindow();

    registerServiceWorker({
      isProd: true,
      nav: { serviceWorker: { register } as unknown as ServiceWorkerContainer },
      win: win as unknown as Window,
      doc: { readyState: 'interactive' } as Document,
    });

    expect(register).not.toHaveBeenCalled();
    expect(win.addEventListener).toHaveBeenCalledWith('load', expect.any(Function), { once: true });

    win.fire('load');
    expect(register).toHaveBeenCalledWith('./sw.js', { updateViaCache: 'none' });
  });

  it('registers immediately when document is already complete', () => {
    const register = vi.fn(() => Promise.resolve({} as ServiceWorkerRegistration));
    const win = createMockWindow();

    registerServiceWorker({
      isProd: true,
      nav: { serviceWorker: { register } as unknown as ServiceWorkerContainer },
      win: win as unknown as Window,
      doc: { readyState: 'complete' } as Document,
    });

    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('./sw.js', { updateViaCache: 'none' });
    expect(win.addEventListener).not.toHaveBeenCalled();
  });

  it('swallows rejected registration promises without throwing', async () => {
    const register = vi.fn(() => Promise.reject(new Error('denied')));

    expect(() =>
      registerServiceWorker({
        isProd: true,
        nav: { serviceWorker: { register } as unknown as ServiceWorkerContainer },
        win: null,
        doc: { readyState: 'complete' } as Document,
      }),
    ).not.toThrow();

    await Promise.resolve();
    expect(register).toHaveBeenCalledTimes(1);
  });
});
