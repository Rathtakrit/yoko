export interface RegisterServiceWorkerOptions {
  isProd?: boolean;
  swUrl?: string;
  nav?: Pick<Navigator, 'serviceWorker'> | null;
  win?: Pick<Window, 'addEventListener'> | null;
  doc?: Pick<Document, 'readyState'> | null;
}

export function registerServiceWorker(options: RegisterServiceWorkerOptions = {}): void {
  const isProd = options.isProd ?? import.meta.env.PROD;
  if (!isProd) return;

  const nav =
    options.nav !== undefined
      ? options.nav
      : typeof navigator !== 'undefined'
        ? navigator
        : null;
  if (!nav || !('serviceWorker' in nav) || !nav.serviceWorker) return;

  const win =
    options.win !== undefined
      ? options.win
      : typeof window !== 'undefined'
        ? window
        : null;
  const doc =
    options.doc !== undefined
      ? options.doc
      : typeof document !== 'undefined'
        ? document
        : null;
  const swUrl = options.swUrl ?? './sw.js';

  const register = (): void => {
    try {
      void Promise.resolve(nav.serviceWorker.register(swUrl, { updateViaCache: 'none' })).catch(
        () => {},
      );
    } catch {
      // Ignore registration failures so app playback continues unaffected
    }
  };

  if (doc?.readyState === 'complete' || !win) {
    register();
    return;
  }

  win.addEventListener('load', register, { once: true });
}
