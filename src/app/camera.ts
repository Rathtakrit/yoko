import type { Platform } from './platform';

export const SCAN_WIDTH = 160;
export const SCAN_HEIGHT = 120;

export interface CoverCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Computes the source rectangle inside the raw camera video frame that matches
 * CSS `object-fit: cover` inside the visible stage container.
 */
export function computeCoverCropRect(
  videoWidth: number,
  videoHeight: number,
  stageWidth: number,
  stageHeight: number,
): CoverCropRect {
  if (videoWidth <= 0 || videoHeight <= 0 || stageWidth <= 0 || stageHeight <= 0) {
    return { sx: 0, sy: 0, sw: Math.max(1, videoWidth), sh: Math.max(1, videoHeight) };
  }

  const videoAspect = videoWidth / videoHeight;
  const stageAspect = stageWidth / stageHeight;

  if (videoAspect > stageAspect) {
    const sw = videoHeight * stageAspect;
    const sx = (videoWidth - sw) * 0.5;
    return { sx, sy: 0, sw, sh: videoHeight };
  }

  const sh = videoWidth / stageAspect;
  const sy = (videoHeight - sh) * 0.5;
  return { sx: 0, sy, sw: videoWidth, sh };
}

export type CameraErrorKind =
  | 'permission-denied' | 'dismissed' | 'not-found' | 'in-use' | 'insecure-context'
  | 'disconnected' | 'in-app' | 'timeout' | 'unknown';

export type CameraState =
  | { phase: 'idle' | 'requesting' | 'interrupted' }
  | { phase: 'warming' | 'live'; stream: MediaStream }
  | { phase: 'error'; kind: CameraErrorKind };

export function cameraHelp(kind: CameraErrorKind | 'interrupted', device: Platform): [string, string] {
  const browser = device === 'android' ? 'Chrome' : device.startsWith('ios') ? 'Safari' : 'your browser';
  switch (kind) {
    case 'permission-denied':
      return ['Camera blocked', {
        ios: 'In Safari’s page menu, open Website Settings and allow the camera.',
        'ios-app': 'In Settings, open Privacy & Security → Camera and allow YOKO.',
        android: 'In Chrome, tap the site controls beside the address, then allow Camera in Permissions.',
        desktop: 'Open the site settings beside the address and allow camera access.',
      }[device]];
    case 'dismissed': return ['Camera request closed', 'Try again and choose Allow when asked.'];
    case 'insecure-context': return ['Secure connection needed', 'Open this page over HTTPS to use the camera.'];
    case 'in-app': return ['Camera unavailable here', `Open this page in ${browser} to use the camera.`];
    case 'not-found': return ['No camera found', device === 'desktop'
      ? 'Connect or enable a camera, then try again.' : 'Enable the camera in device settings, then try again.'];
    case 'in-use': return ['Camera busy', 'Close other apps or tabs using the camera, then try again.'];
    case 'disconnected': return ['Camera disconnected', device === 'desktop'
      ? 'Reconnect your camera or try another one.' : 'Return to YOKO and try again.'];
    case 'timeout': return ['Camera took too long', 'Check for a camera prompt, then try again.'];
    case 'interrupted': return ['Camera paused', 'Resume when you’re ready to play.'];
    case 'unknown': return ['Camera didn’t start', `Check camera access for ${browser}, then try again.`];
  }
}

export function classifyCameraError(err: unknown, permission?: PermissionState, ua = ''): CameraErrorKind {
  const name = err && typeof err === 'object' && 'name' in err ? err.name : '';
  const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      if (/Instagram|FBAN|FBAV|Line\/|; wv\)|MicroMessenger/i.test(ua)) return 'in-app';
      if (/dismiss|cancel/i.test(message) || (permission === 'prompt' && !/denied/i.test(message))) {
        return 'dismissed';
      }
      return 'permission-denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError': return 'not-found';
    case 'TrackStartError':
    case 'NotReadableError': return 'in-use';
    case 'AbortError': return 'disconnected';
    default: return 'unknown';
  }
}

export class CameraSession {
  private state: CameraState = { phase: 'idle' };
  private permission?: PermissionStatus;
  private timeout?: number;
  private listeners?: AbortController;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly onChange: (state: CameraState) => void,
  ) {
    navigator.permissions?.query({ name: 'camera' }).then((status) => {
      this.permission = status;
      status.addEventListener('change', () => {
        if (status.state === 'granted' && this.state.phase === 'error' &&
          ['permission-denied', 'dismissed', 'timeout'].includes(this.state.kind)) this.start();
      });
    }).catch(() => { /* Camera permission queries are optional. */ });

    navigator.mediaDevices?.addEventListener('devicechange', async () => {
      const current = this.state;
      if (current.phase !== 'error' || !['disconnected', 'not-found'].includes(current.kind)) return;
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (this.state === current && devices.some((device) => device.kind === 'videoinput')) this.start();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || this.state.phase !== 'live') return;
      const track = this.state.stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') this.fail('disconnected');
      else if (track.muted || video.paused) this.interrupt();
    });
  }

  get stream(): MediaStream | null {
    return this.state.phase === 'live' ? this.state.stream : null;
  }

  private change(next: CameraState): void {
    const previous = this.state;
    this.state = next;
    if (next.phase !== 'requesting' && next.phase !== 'warming') window.clearTimeout(this.timeout);
    this.onChange(next);
    if ('stream' in previous && !('stream' in next)) {
      this.listeners?.abort();
      this.video.srcObject = null;
      previous.stream.getTracks().forEach((track) => track.stop());
    }
  }

  private fail(kind: CameraErrorKind): void {
    this.change({ phase: 'error', kind });
  }

  private failLater(): void {
    window.clearTimeout(this.timeout);
    this.timeout = window.setTimeout(() => this.fail('timeout'), 10_000);
  }

  private interrupt(): void {
    this.change({ phase: 'interrupted' });
  }

  stop(): void {
    this.change({ phase: 'idle' });
  }

  async start(): Promise<void> {
    if (document.hidden || ['requesting', 'warming', 'live'].includes(this.state.phase)) return;
    if (!window.isSecureContext) return this.fail('insecure-context');
    if (!navigator.mediaDevices?.getUserMedia) return this.fail('in-app');

    // getUserMedia cannot be cancelled. A late reply belongs only to its original request.
    const request = { phase: 'requesting' } as const;
    this.change(request);
    // While the browser asks for permission, the player may take as long as they like.
    if (this.permission?.state !== 'prompt') this.failLater();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 720 },
          height: { ideal: 1280 },
          frameRate: { ideal: 60 },
        },
      });
    } catch (error) {
      if (this.state === request) {
        this.fail(classifyCameraError(error, this.permission?.state, navigator.userAgent));
      }
      return;
    }
    if (this.state !== request) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    await this.warmUp(stream);
  }

  private async warmUp(stream: MediaStream): Promise<void> {
    const warming = { phase: 'warming', stream } as const;
    this.change(warming);
    this.failLater();
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState === 'ended') return this.fail('disconnected');
    this.listeners = new AbortController();
    const { signal } = this.listeners;
    track.addEventListener('ended', () => this.fail('disconnected'), { signal });
    track.addEventListener('mute', () => this.interrupt(), { signal });
    this.video.srcObject = stream;
    try {
      await this.video.play();
    } catch {
      if (this.state === warming) this.interrupt();
      return;
    }
    if (this.state !== warming) return;
    if (track.muted || this.video.paused) return this.interrupt();
    this.video.addEventListener('pause', () => this.interrupt(), { signal });
    this.change({ phase: 'live', stream });
  }
}

export class FrameScanner {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(
    public readonly width = SCAN_WIDTH,
    public readonly height = SCAN_HEIGHT,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    const context = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      throw new Error('Could not acquire 2D context for frame scanning');
    }
    this.ctx = context;
  }

  captureMirroredFrame(
    video: HTMLVideoElement,
    stageWidth: number,
    stageHeight: number,
  ): { imageData: ImageData; crop: CoverCropRect } | null {
    if (
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0 ||
      stageWidth <= 0 ||
      stageHeight <= 0
    ) {
      return null;
    }

    const crop = computeCoverCropRect(
      video.videoWidth,
      video.videoHeight,
      stageWidth,
      stageHeight,
    );

    this.ctx.save();
    this.ctx.translate(this.width, 0);
    this.ctx.scale(-1, 1);
    this.ctx.drawImage(
      video,
      crop.sx,
      crop.sy,
      crop.sw,
      crop.sh,
      0,
      0,
      this.width,
      this.height,
    );
    this.ctx.restore();

    return {
      imageData: this.ctx.getImageData(0, 0, this.width, this.height),
      crop,
    };
  }
}
