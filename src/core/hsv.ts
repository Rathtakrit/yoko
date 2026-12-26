import type { ColorRange, HsvColor } from './types';

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

/**
 * Converts 8-bit sRGB channels [0, 255] to HSV (h in [0, 360), s and v in [0, 1]).
 */
export function rgbToHsv(r: number, g: number, b: number): HsvColor {
  const max = r > g ? (r > b ? r : b) : g > b ? g : b;
  const min = r < g ? (r < b ? r : b) : g < b ? g : b;
  const delta = max - min;
  const v = max / 255;

  if (delta === 0 || max === 0) {
    return { h: 0, s: 0, v };
  }

  const s = delta / max;
  let h: number;
  if (max === r) {
    h = 60 * (((g - b) / delta) % 6);
  } else if (max === g) {
    h = 60 * ((b - r) / delta + 2);
  } else {
    h = 60 * ((r - g) / delta + 4);
  }

  if (h < 0) {
    h += 360;
  }

  return { h, s, v };
}

/**
 * Shortest circular distance between two hues in degrees [0, 180].
 */
export function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

export const HALF_SQRT_3 = Math.sqrt(3) / 2;

/** Distance from grey on the 0 to 255 scale, measured on the plane where hue is the angle. */
export function chromaOf(r: number, g: number, b: number): number {
  return Math.hypot(r - (g + b) * 0.5, (g - b) * HALF_SQRT_3);
}

/** Colour strength of the calibrated tape on the 0 to 255 scale. */
export function tapeChroma(range: ColorRange): number {
  const channel = (at: number) => parseInt(range.sampleHex.slice(at, at + 2), 16);
  return Math.max(24, chromaOf(channel(1), channel(3), channel(5)));
}

/**
 * Fast RGB pixel check against an HSV ColorRange, avoiding full division when V/S fail.
 */
export function matchesColorRange(r: number, g: number, b: number, range: ColorRange): boolean {
  const max = r > g ? (r > b ? r : b) : g > b ? g : b;
  const min = r < g ? (r < b ? r : b) : g < b ? g : b;
  const v = max / 255;

  if (v < range.minValue) {
    return false;
  }

  const delta = max - min;
  if (max === 0 || delta === 0) {
    return range.minSaturation <= 0;
  }

  if (delta / max < range.minSaturation) {
    return false;
  }

  let h: number;
  if (max === r) {
    h = 60 * (((g - b) / delta) % 6);
  } else if (max === g) {
    h = 60 * ((b - r) / delta + 2);
  } else {
    h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) {
    h += 360;
  }

  return hueDistance(h, range.hueCenter) <= range.hueTolerance;
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** How far from the tap the tape may be, in standard deviations of a finger's aim. */
const TAP_REACH = 2;

/**
 * Builds a ColorRange from the tape nearest to a tap at normalized (nx, ny). A tip across the room
 * is only a few scan pixels wide, so the patch around the tap is mostly background. This finds the
 * most colourful spot close to the tap and averages only the pixels that match it.
 */
export function sampleColorRangeFromPatch(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  nx: number,
  ny: number,
  radiusPx = 3,
  hueTolerance = 18,
): ColorRange {
  const cx = clamp(Math.floor(nx * width), 0, width - 1);
  const cy = clamp(Math.floor(ny * height), 0, height - 1);
  const reach = radiusPx * TAP_REACH;

  const average = (x: number, y: number): [number, number, number] => {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
      for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
        const p = (yy * width + xx) * 4;
        r += rgba[p];
        g += rgba[p + 1];
        b += rgba[p + 2];
        n++;
      }
    }
    return [r / n, g / n, b / n];
  };

  let best = -1;
  let seedX = cx;
  let seedY = cy;
  for (let y = Math.max(0, cy - reach); y <= Math.min(height - 1, cy + reach); y++) {
    for (let x = Math.max(0, cx - reach); x <= Math.min(width - 1, cx + reach); x++) {
      const [r, g, b] = average(x, y);
      const distSq = (x - cx) ** 2 + (y - cy) ** 2;
      const score = chromaOf(r, g, b) * Math.exp(-distSq / (2 * radiusPx * radiusPx));
      if (score > best) {
        best = score;
        seedX = x;
        seedY = y;
      }
    }
  }

  const seed = average(seedX, seedY);
  const seedHue = rgbToHsv(...seed).h;
  const seedChroma = chromaOf(...seed);
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  let u = 0;
  let v = 0;
  for (let y = Math.max(0, seedY - 2); y <= Math.min(height - 1, seedY + 2); y++) {
    for (let x = Math.max(0, seedX - 2); x <= Math.min(width - 1, seedX + 2); x++) {
      const p = (y * width + x) * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const isSeed = x === seedX && y === seedY;
      if (!isSeed && (chromaOf(r, g, b) < seedChroma || hueDistance(rgbToHsv(r, g, b).h, seedHue) > 30)) continue;
      rs.push(r);
      gs.push(g);
      bs.push(b);
      u += r - (g + b) * 0.5;
      v += (g - b) * HALF_SQRT_3;
    }
  }

  const r = median(rs);
  const g = median(gs);
  const b = median(bs);
  const { s, v: value } = rgbToHsv(r, g, b);
  const hue = (Math.atan2(v, u) * 180) / Math.PI;

  return {
    hueCenter: (Math.round((hue < 0 ? hue + 360 : hue) * 10) / 10) % 360,
    hueTolerance: clamp(hueTolerance, 6, 45),
    minSaturation: clamp(s * 0.45, 0.18, 0.65),
    minValue: clamp(value * 0.35, 0.16, 0.55),
    sampleHex: rgbToHex(r, g, b),
  };
}

export function withHueTolerance(range: ColorRange, hueTolerance: number): ColorRange {
  return {
    ...range,
    hueTolerance: clamp(Math.round(hueTolerance), 6, 45),
  };
}
