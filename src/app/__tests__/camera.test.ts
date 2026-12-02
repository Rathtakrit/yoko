import { describe, expect, it } from 'vitest';
import { computeCoverCropRect } from '../camera';

describe('computeCoverCropRect', () => {
  it('crops horizontally when video is wider than portrait stage', () => {
    const rect = computeCoverCropRect(1280, 720, 390, 640);
    expect(rect.sy).toBe(0);
    expect(rect.sh).toBe(720);
    expect(rect.sw).toBeCloseTo(720 * (390 / 640), 2);
    expect(rect.sx).toBeCloseTo((1280 - rect.sw) * 0.5, 2);
  });

  it('crops vertically when video is taller than stage', () => {
    const rect = computeCoverCropRect(720, 1280, 640, 480);
    expect(rect.sx).toBe(0);
    expect(rect.sw).toBe(720);
    expect(rect.sh).toBeCloseTo(720 / (640 / 480), 2);
    expect(rect.sy).toBeCloseTo((1280 - rect.sh) * 0.5, 2);
  });

  it('returns full frame when aspects match', () => {
    const rect = computeCoverCropRect(640, 480, 320, 240);
    expect(rect).toEqual({ sx: 0, sy: 0, sw: 640, sh: 480 });
  });
});
