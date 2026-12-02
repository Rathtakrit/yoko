export const SCAN_WIDTH = 160;
export const SCAN_HEIGHT = 120;

export interface CoverCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export type CameraErrorKind =
  | 'permission-denied'
  | 'not-found'
  | 'in-use'
  | 'insecure-context'
  | 'unknown';

export type CameraStartResult =
  | { ok: true; stream: MediaStream }
  | { ok: false; kind: CameraErrorKind; title: string; message: string };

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

function classifyCameraError(err: unknown): {
  kind: CameraErrorKind;
  title: string;
  message: string;
} {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name: unknown }).name)
      : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      kind: 'permission-denied',
      title: 'Camera permission needed',
      message:
        'Allow camera access in your browser settings, then tap Retry Camera. Video stays 100% on your device.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      kind: 'not-found',
      title: 'No front camera found',
      message: 'Connect or enable a camera on this device and tap Retry Camera.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      kind: 'in-use',
      title: 'Camera is busy',
      message: 'Another app or tab is using the camera. Close it and tap Retry Camera.',
    };
  }

  return {
    kind: 'unknown',
    title: 'Could not start camera',
    message:
      err instanceof Error && err.message
        ? err.message
        : 'Unexpected camera error. Check permissions and tap Retry Camera.',
  };
}

export async function startFrontCamera(video: HTMLVideoElement): Promise<CameraStartResult> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return {
      ok: false,
      kind: 'insecure-context',
      title: 'HTTPS required for camera',
      message: 'Open YOKO over HTTPS (or localhost) so Safari/browsers allow front-camera access.',
    };
  }

  const preferredConstraints: MediaStreamConstraints = {
    audio: false,
    video: {
      facingMode: { ideal: 'user' },
      width: { ideal: 720 },
      height: { ideal: 1280 },
      frameRate: { ideal: 60, min: 24 },
    },
  };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(preferredConstraints);
  } catch (err) {
    const errName =
      typeof err === 'object' && err !== null && 'name' in err
        ? String((err as { name: unknown }).name)
        : '';
    if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user' },
        });
      } catch (fallbackErr) {
        return { ok: false, ...classifyCameraError(fallbackErr) };
      }
    } else {
      return { ok: false, ...classifyCameraError(err) };
    }
  }

  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;

  try {
    await new Promise<void>((resolve) => {
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
        resolve();
        return;
      }
      const onLoaded = () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        resolve();
      };
      video.addEventListener('loadedmetadata', onLoaded, { once: true });
    });
    await video.play();
  } catch (err) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
    return { ok: false, ...classifyCameraError(err) };
  }

  return { ok: true, stream };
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
