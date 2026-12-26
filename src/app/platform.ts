export type Platform = 'ios' | 'ios-app' | 'android' | 'desktop';

export function isInstalled(): boolean {
  return matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    return isInstalled() ? 'ios-app' : 'ios';
  }
  return /Android/.test(ua) ? 'android' : 'desktop';
}
