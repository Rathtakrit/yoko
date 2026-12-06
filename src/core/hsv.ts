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

interface PatchPixel {
  r: number;
  g: number;
  b: number;
  h: number;
  s: number;
  v: number;
  chroma: number;
}

/**
 * Samples a square patch around normalized coordinates (nx, ny) to construct a ColorRange.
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
  const cx = clamp(Math.round(nx * (width - 1)), 0, width - 1);
  const cy = clamp(Math.round(ny * (height - 1)), 0, height - 1);

  const pixels: PatchPixel[] = [];
  const yStart = Math.max(0, cy - radiusPx);
  const yEnd = Math.min(height - 1, cy + radiusPx);
  const xStart = Math.max(0, cx - radiusPx);
  const xEnd = Math.min(width - 1, cx + radiusPx);

  for (let y = yStart; y <= yEnd; y++) {
    const rowOffset = y * width;
    for (let x = xStart; x <= xEnd; x++) {
      const idx = (rowOffset + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const hsv = rgbToHsv(r, g, b);
      pixels.push({
        r,
        g,
        b,
        h: hsv.h,
        s: hsv.s,
        v: hsv.v,
        chroma: hsv.s * hsv.v,
      });
    }
  }

  pixels.sort((a, b) => b.chroma - a.chroma);
  const minCount = Math.min(pixels.length, 5);
  const topCount = Math.max(minCount, Math.ceil(pixels.length * 0.5));
  const topHalf = pixels.slice(0, topCount);

  // Exclude remaining achromatic background pixels if a thin marker tip has >= minCount chromatic pixels.
  const peakChroma = pixels.length > 0 ? pixels[0].chroma : 0;
  const chromatic =
    peakChroma > 0 ? topHalf.filter((px) => px.chroma >= peakChroma * 0.25) : topHalf;
  const selected = chromatic.length >= minCount ? chromatic : topHalf;

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const ss: number[] = [];
  const vs: number[] = [];
  let sumCos = 0;
  let sumSin = 0;

  for (let i = 0; i < selected.length; i++) {
    const px = selected[i];
    rs.push(px.r);
    gs.push(px.g);
    bs.push(px.b);
    ss.push(px.s);
    vs.push(px.v);

    const weight = Math.max(0.05, px.chroma);
    const rad = (px.h * Math.PI) / 180;
    sumCos += Math.cos(rad) * weight;
    sumSin += Math.sin(rad) * weight;
  }

  let meanHue = (Math.atan2(sumSin, sumCos) * 180) / Math.PI;
  if (meanHue < 0) {
    meanHue += 360;
  }

  const medS = median(ss);
  const medV = median(vs);

  return {
    hueCenter: Math.round(meanHue * 10) / 10,
    hueTolerance: clamp(hueTolerance, 6, 45),
    minSaturation: clamp(medS * 0.38, 0.16, 0.6),
    minValue: clamp(medV * 0.3, 0.14, 0.5),
    sampleHex: rgbToHex(median(rs), median(gs), median(bs)),
  };
}

export function withHueTolerance(range: ColorRange, hueTolerance: number): ColorRange {
  return {
    ...range,
    hueTolerance: clamp(Math.round(hueTolerance), 6, 45),
  };
}
