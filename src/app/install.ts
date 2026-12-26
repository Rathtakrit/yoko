import { isInstalled, platform } from './platform';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}

export function setupInstall(): void {
  const hint = document.getElementById('install-hint')!;
  const install = document.getElementById('install-btn')!;
  const dismiss = document.getElementById('dismiss-install')!;
  const key = 'yoko:install-dismissed';
  let prompt: InstallPrompt | undefined;
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(key) === '1';
  } catch { /* Storage is optional. */ }

  const safari = platform() === 'ios' && /Version\/.+Safari\//.test(navigator.userAgent);
  function refresh(): void {
    hint.hidden = dismissed || isInstalled() || (!safari && !prompt);
    install.hidden = !prompt;
    document.getElementById('install-ios')!.hidden = !!prompt;
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    prompt = event as InstallPrompt;
    refresh();
  });
  install.addEventListener('click', () => {
    void prompt?.prompt().catch(() => {});
    prompt = undefined;
    refresh();
  });
  dismiss.addEventListener('click', () => {
    dismissed = true;
    try {
      localStorage.setItem(key, '1');
    } catch { /* Keep it dismissed for this visit. */ }
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    dismissed = true;
    refresh();
  });
  matchMedia('(display-mode: standalone)').addEventListener('change', refresh);
  refresh();
}
