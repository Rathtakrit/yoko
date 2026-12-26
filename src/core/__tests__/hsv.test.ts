import { describe, expect, it } from 'vitest';
import {
  hueDistance,
  matchesColorRange,
  rgbToHex,
  rgbToHsv,
  sampleColorRangeFromPatch,
  withHueTolerance,
} from '../hsv';

describe('hsv color utilities', () => {
  it('converts primary and grayscale RGB colors to HSV accurately', () => {
    expect(rgbToHsv(255, 0, 0)).toEqual({ h: 0, s: 1, v: 1 });
    expect(rgbToHsv(0, 255, 0)).toEqual({ h: 120, s: 1, v: 1 });
    expect(rgbToHsv(0, 0, 255)).toEqual({ h: 240, s: 1, v: 1 });
    expect(rgbToHsv(0, 0, 0)).toEqual({ h: 0, s: 0, v: 0 });
    expect(rgbToHsv(128, 128, 128).s).toBe(0);
    expect(rgbToHsv(255, 255, 255)).toEqual({ h: 0, s: 0, v: 1 });
  });

  it('computes circular hue distance including 0/360 wrap-around', () => {
    expect(hueDistance(355, 5)).toBe(10);
    expect(hueDistance(5, 355)).toBe(10);
    expect(hueDistance(10, 190)).toBe(180);
  });

  it('matches red wrap-around colors around hueCenter = 0', () => {
    const redRange = {
      hueCenter: 2,
      hueTolerance: 15,
      minSaturation: 0.4,
      minValue: 0.3,
      sampleHex: '#ef4444',
    };

    // Hue ~352° (red-magenta)
    expect(matchesColorRange(230, 30, 56, redRange)).toBe(true);
    // Hue ~12° (red-orange)
    expect(matchesColorRange(240, 70, 30, redRange)).toBe(true);
    // Gray / low saturation rejected
    expect(matchesColorRange(180, 175, 175, redRange)).toBe(false);
    // Dark pixel rejected
    expect(matchesColorRange(40, 5, 5, redRange)).toBe(false);
    // Green rejected
    expect(matchesColorRange(20, 220, 40, redRange)).toBe(false);
  });

  it('samples a colored patch including red wrap-around hue and builds valid thresholds', () => {
    const width = 20;
    const height = 20;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Fill a red patch near center with hues wrapping across 355° and 5°
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const even = (x + y) % 2 === 0;
        rgba[idx] = 235;
        rgba[idx + 1] = even ? 25 : 45;
        rgba[idx + 2] = even ? 45 : 25;
        rgba[idx + 3] = 255;
      }
    }

    const sampled = sampleColorRangeFromPatch(rgba, width, height, 0.5, 0.5, 3, 18);
    expect(hueDistance(sampled.hueCenter, 0)).toBeLessThan(5);
    expect(sampled.hueTolerance).toBe(18);
    expect(sampled.minSaturation).toBeGreaterThanOrEqual(0.18);
    expect(sampled.minValue).toBeGreaterThanOrEqual(0.16);
    expect(sampled.sampleHex).toMatch(/^#[0-9a-f]{6}$/);

    const tuned = withHueTolerance(sampled, 60);
    expect(tuned.hueTolerance).toBe(45);
    expect(rgbToHex(255, 16, 0)).toBe('#ff1000');
  });

  it('samples a small tip when the tap lands beside it', () => {
    const rgba = new Uint8ClampedArray(40 * 40 * 4).fill(90);
    for (let y = 18; y < 21; y++) {
      for (let x = 23; x < 26; x++) rgba.set([30, 230, 60, 255], (y * 40 + x) * 4);
    }
    const range = sampleColorRangeFromPatch(rgba, 40, 40, 20.5 / 40, 20.5 / 40);
    expect(range.sampleHex).toBe('#1ee63c');
    expect(hueDistance(range.hueCenter, 129)).toBeLessThan(4);
  });
});
