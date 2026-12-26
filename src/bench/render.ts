import { isHidden, kneeOffset, tipAt, type KickStroke, type StickPath } from './motion';
import { createNoiseTable, createRandom } from './random';

type Rgb = readonly [number, number, number];

export interface CameraModel {
  fps: number;
  /** Shutter time. Motion during it smears into a streak. */
  exposureMs: number;
  /** Light on the scene, where 1 is a bright room. */
  light: number;
  /** How much of the lost light the camera's automatic gain wins back, from 0 to 1. */
  autoGain: number;
  /** Channel gains of the room light. */
  tint: Rgb;
  /** Noise per scan pixel on a 0 to 255 scale, measured at mid grey. */
  noise: number;
  /** Colour left after the phone's low-light denoiser, from 0 to 1. */
  chroma: number;
  /** Share of frames that never arrive, on their own and in bursts of three. */
  dropRate: number;
  burstRate: number;
  /** Late-delivery jitter added to the timestamp the tracker sees. */
  jitterMs: number;
}

export interface Distractor {
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Sideways sway in stage widths, for a moving object. */
  sway?: number;
}

export interface Scene {
  durationMs: number;
  sticks: readonly [StickPath, StickPath];
  kicks: readonly KickStroke[];
  tape: string;
  /** Length of the taped patch in centimetres. */
  tapeCm: number;
  shirt: string;
  distractors: readonly Distractor[];
  camera: CameraModel;
  /** Stage width over height. */
  aspect: number;
  seed: number;
}

export interface SceneFrame {
  index: number;
  /** Middle of the exposure. The tip truth is read here. */
  midMs: number;
  /** End of the exposure plus jitter. The tracker sees this timestamp. */
  nowMs: number;
}

/** Height of the visible scene at the player's distance. */
const STAGE_METRES = 1.3;
const SKIN = '#c68e6d';
const WOOD = '#c9a26c';
const WALL = '#b8b2a6';
const TROUSERS = '#39465c';

function linear(hex: string): Rgb {
  const channel = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel(1), channel(3), channel(5)];
}

const ENCODE = Uint8ClampedArray.from({ length: 4097 }, (_, i) => {
  const c = i / 4096;
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
});

export function listFrames(scene: Scene): SceneFrame[] {
  const { fps, exposureMs, dropRate, burstRate, jitterMs } = scene.camera;
  const random = createRandom(scene.seed * 7919 + 17);
  const frames: SceneFrame[] = [];
  let burst = 0;
  for (let index = 0; index * (1000 / fps) < scene.durationMs; index++) {
    const startMs = (index * 1000) / fps;
    const single = random() < dropRate;
    if (random() < burstRate) burst = 3;
    const late = random() * jitterMs;
    if (startMs > 600 && (single || burst > 0)) {
      burst = Math.max(0, burst - 1);
      continue;
    }
    frames.push({ index, midMs: startMs + exposureMs / 2, nowMs: startMs + exposureMs + late });
  }
  return frames;
}

/** Draws the player as an upright, mirrored scan frame of any size. */
export class SceneRenderer {
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
  private readonly room: Float32Array;
  private readonly base: Float32Array;
  private readonly sum: Float32Array;
  private readonly work: Float32Array;
  private readonly stamp: Int32Array;
  private readonly touched: Int32Array;
  private touchedCount = 0;
  private stampId = 0;
  private under: Float32Array = new Float32Array(0);
  private readonly noise: Float32Array;
  private readonly noiseRandom: () => number;
  private readonly pxPerMetreX: number;
  private readonly pxPerMetreY: number;
  private readonly tape: Rgb;
  private readonly shirt: Rgb;

  constructor(
    private readonly scene: Scene,
    readonly width: number,
    readonly height: number,
  ) {
    const size = width * height;
    this.rgba = new Uint8ClampedArray(size * 4);
    this.room = new Float32Array(size * 3);
    this.base = new Float32Array(size * 3);
    this.sum = new Float32Array(size * 3);
    this.work = new Float32Array(size * 3);
    this.stamp = new Int32Array(size);
    this.touched = new Int32Array(size);
    this.noiseRandom = createRandom(scene.seed * 104729 + 3);
    this.noise = createNoiseTable(this.noiseRandom);
    this.pxPerMetreY = height / STAGE_METRES;
    this.pxPerMetreX = width / (STAGE_METRES * scene.aspect);
    this.tape = linear(scene.tape);
    this.shirt = linear(scene.shirt);
    this.paintRoom();
  }

  private paintRoom(): void {
    const wall = linear(WALL);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const shade = 0.82 + 0.25 * (x / this.width) - 0.18 * (y / this.height) + 0.03 * Math.sin(x * 0.4) * Math.sin(y * 0.23);
        const i = (y * this.width + x) * 3;
        for (let c = 0; c < 3; c++) this.room[i + c] = wall[c] * shade;
      }
    }
    this.begin(this.room);
    this.capsule(0.5, 0.34, 0.5, 0.62, 0.17, this.shirt);
    this.capsule(0.5, 0.1, 0.5, 0.16, 0.085, linear(SKIN));
    for (const d of this.scene.distractors) if (!d.sway) this.box(d, 0);
    this.commit(this.room, this.room);
  }

  /** Starts a layer of shapes that will be painted in order over `under`. */
  private begin(under: Float32Array): void {
    this.stampId++;
    this.touchedCount = 0;
    this.under = under;
  }

  private paint(pixel: number, coverage: number, color: Rgb): void {
    const i = pixel * 3;
    if (this.stamp[pixel] !== this.stampId) {
      this.stamp[pixel] = this.stampId;
      this.touched[this.touchedCount++] = pixel;
      this.work[i] = this.under[i];
      this.work[i + 1] = this.under[i + 1];
      this.work[i + 2] = this.under[i + 2];
    }
    this.work[i] += (color[0] - this.work[i]) * coverage;
    this.work[i + 1] += (color[1] - this.work[i + 1]) * coverage;
    this.work[i + 2] += (color[2] - this.work[i + 2]) * coverage;
  }

  private commit(target: Float32Array, under: Float32Array, weight = 1): void {
    for (let n = 0; n < this.touchedCount; n++) {
      const i = this.touched[n] * 3;
      for (let c = 0; c < 3; c++) target[i + c] += (this.work[i + c] - under[i + c]) * weight;
    }
  }

  private box(d: Distractor, shift: number): void {
    const color = linear(d.color);
    const x0 = Math.max(0, Math.round((d.x + shift) * this.width));
    const x1 = Math.min(this.width, Math.round((d.x + shift + d.width) * this.width));
    const y0 = Math.max(0, Math.round(d.y * this.height));
    const y1 = Math.min(this.height, Math.round((d.y + d.height) * this.height));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) this.paint(y * this.width + x, 1, color);
  }

  /** Round-ended bar between two stage points, `radius` in metres, with 3x3 supersampled edges. */
  private capsule(ax: number, ay: number, bx: number, by: number, radius: number, color: Rgb): void {
    const sx = this.pxPerMetreX;
    const sy = this.pxPerMetreY;
    const axPx = ax * this.width;
    const ayPx = ay * this.height;
    const bxPx = bx * this.width;
    const byPx = by * this.height;
    const x0 = Math.max(0, Math.floor(Math.min(axPx, bxPx) - radius * sx));
    const x1 = Math.min(this.width - 1, Math.ceil(Math.max(axPx, bxPx) + radius * sx));
    const y0 = Math.max(0, Math.floor(Math.min(ayPx, byPx) - radius * sy));
    const y1 = Math.min(this.height - 1, Math.ceil(Math.max(ayPx, byPx) + radius * sy));
    const dx = (bxPx - axPx) / sx;
    const dy = (byPx - ayPx) / sy;
    const lengthSq = dx * dx + dy * dy;
    const distSq = (px: number, py: number) => {
      const mx = (px - axPx) / sx;
      const my = (py - ayPx) / sy;
      const u = lengthSq > 0 ? Math.min(1, Math.max(0, (mx * dx + my * dy) / lengthSq)) : 0;
      return (mx - u * dx) ** 2 + (my - u * dy) ** 2;
    };
    const reach = 0.72 * Math.max(1 / sx, 1 / sy);
    const inner = Math.max(0, radius - reach) ** 2;
    const outer = (radius + reach) ** 2;
    const edge = radius * radius;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = distSq(x + 0.5, y + 0.5);
        if (d > outer) continue;
        let coverage = 1;
        if (d > inner) {
          let hits = 0;
          for (let j = 0; j < 3; j++) {
            for (let i = 0; i < 3; i++) {
              if (distSq(x + (i + 0.5) / 3, y + (j + 0.5) / 3) <= edge) hits++;
            }
          }
          coverage = hits / 9;
        }
        if (coverage > 0) this.paint(y * this.width + x, coverage, color);
      }
    }
  }

  private gripOf(stick: number, tip: { x: number; y: number }): { x: number; y: number } {
    // The hand follows the tip loosely, a forearm below and outside it.
    const side = stick === 0 ? -1 : 1;
    const rest = this.scene.sticks[stick].rest;
    return {
      x: rest.x + (tip.x - rest.x) * 0.55 + side * 0.1,
      y: rest.y + (tip.y - rest.y) * 0.35 + 0.12,
    };
  }

  render(frame: SceneFrame): Uint8ClampedArray<ArrayBuffer> {
    const { sticks, kicks, camera, distractors } = this.scene;
    const skin = linear(SKIN);
    const wood = linear(WOOD);
    const trousers = linear(TROUSERS);

    this.base.set(this.room);
    this.begin(this.room);
    for (const d of distractors) if (d.sway) this.box(d, d.sway * Math.sin(frame.midMs * 0.004));
    const knee = 0.82 + kneeOffset(kicks, frame.midMs);
    this.capsule(0.36, 0.82, 0.3, 1.05, 0.075, trousers);
    this.capsule(0.67, knee, 0.7, 1.05, 0.075, trousers);
    for (const fold of [0.025, 0.06]) this.capsule(0.62, knee + fold, 0.7, knee + fold + 0.012, 0.005, linear('#232c3b'));
    for (let s = 0; s < 2; s++) {
      const grip = this.gripOf(s, tipAt(sticks[s], frame.midMs));
      const side = s === 0 ? -1 : 1;
      this.capsule(0.5 + side * 0.26, 0.34, 0.5 + side * 0.34, 0.6, 0.045, this.shirt);
      this.capsule(0.5 + side * 0.34, 0.6, grip.x, grip.y, 0.032, skin);
      this.capsule(grip.x, grip.y, grip.x, grip.y, 0.045, skin);
    }
    this.commit(this.base, this.room);

    this.sum.set(this.base);
    const steps = Math.min(24, Math.max(3, Math.ceil(camera.exposureMs / 1.2)));
    const tapeShare = Math.min(0.9, this.scene.tapeCm / 100 / 0.2);
    for (let k = 0; k < steps; k++) {
      const t = frame.midMs + ((k + 0.5) / steps - 0.5) * camera.exposureMs;
      this.begin(this.base);
      for (let s = 0; s < 2; s++) {
        const tip = tipAt(sticks[s], t);
        const grip = this.gripOf(s, tip);
        const ux = tip.x - grip.x;
        const uy = tip.y - grip.y;
        const half = tapeShare / 2;
        // `tip` is the centre of the tape, so half of it extends past the point.
        this.capsule(grip.x, grip.y, tip.x + ux * half, tip.y + uy * half, 0.007, wood);
        this.capsule(tip.x - ux * half, tip.y - uy * half, tip.x + ux * half, tip.y + uy * half, 0.0085, this.tape);
        if (isHidden(sticks[s], t)) this.capsule(tip.x, tip.y, tip.x, tip.y, 0.06, this.shirt);
      }
      this.commit(this.sum, this.base, 1 / steps);
    }

    this.expose();
    return this.rgba;
  }

  /** Light, sensor noise, automatic gain, low-light denoise and sRGB encoding. */
  private expose(): void {
    const { light, autoGain, tint, noise, chroma } = this.scene.camera;
    const level = light + (1 - light) * autoGain;
    // At mid grey, one 8-bit step is about 0.0033 in linear light.
    const sigma = noise * 0.0033;
    const offsets = [0, 1, 2, 3].map(() => Math.floor(this.noiseRandom() * this.noise.length));
    const mask = this.noise.length - 1;
    const pixels = this.width * this.height;
    for (let p = 0; p < pixels; p++) {
      const i = p * 3;
      const shared = this.noise[(offsets[3] + p * 7) & mask] * 0.6;
      let r = this.sum[i] * level * tint[0];
      let g = this.sum[i + 1] * level * tint[1];
      let b = this.sum[i + 2] * level * tint[2];
      r += sigma * Math.sqrt(0.25 + 3.4 * r) * (shared + 0.8 * this.noise[(offsets[0] + p) & mask]);
      g += sigma * Math.sqrt(0.25 + 3.4 * g) * (shared + 0.8 * this.noise[(offsets[1] + p * 3) & mask]);
      b += sigma * Math.sqrt(0.25 + 3.4 * b) * (shared + 0.8 * this.noise[(offsets[2] + p * 5) & mask]);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const o = p * 4;
      this.rgba[o] = encode(luma + (r - luma) * chroma);
      this.rgba[o + 1] = encode(luma + (g - luma) * chroma);
      this.rgba[o + 2] = encode(luma + (b - luma) * chroma);
      this.rgba[o + 3] = 255;
    }
  }
}

function encode(c: number): number {
  return ENCODE[c <= 0 ? 0 : c >= 1 ? 4096 : Math.round(c * 4096)];
}
