import type { HitEvent, HitZone, KickConfig } from './types';

export interface KickMotionSample {
  /** Normalized live motion meter [0, 1]. */
  level: number;
  /** Signed vertical optical flow (+ = downward, - = upward). */
  signedFlow: number;
  /** Mean exposure-compensated luminance diff inside KICK zone. */
  energy: number;
  hit: HitEvent | null;
  armed: boolean;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

const IDLE_SAMPLE: KickMotionSample = {
  level: 0,
  signedFlow: 0,
  energy: 0,
  hit: null,
  armed: true,
};

/**
 * Tracks tape-free leg, thigh, knee, or foot motion inside the KICK zone
 * using exposure-compensated temporal luminance diff and 1D vertical optical flow.
 */
export class KickMotionDetector {
  private prevLuma = new Uint8Array(0);
  private currLuma = new Uint8Array(0);
  private initialized = false;
  private lastZoneKey = '';
  private lastFrameMs: number | null = null;
  private lastHitMs = -Infinity;
  private armed = true;
  private nextHitId = 100000;

  reset(): void {
    this.initialized = false;
    this.lastZoneKey = '';
    this.lastFrameMs = null;
    this.lastHitMs = -Infinity;
    this.armed = true;
  }

  private ensureCapacity(pixelCount: number): void {
    if (this.currLuma.length < pixelCount) {
      this.currLuma = new Uint8Array(pixelCount);
      this.prevLuma = new Uint8Array(pixelCount);
      this.initialized = false;
    }
  }

  private copyRegionToPrev(
    x0: number,
    x1: number,
    yStart: number,
    yEnd: number,
    width: number,
  ): void {
    for (let y = yStart; y <= yEnd; y++) {
      const rowOffset = y * width;
      this.prevLuma.set(
        this.currLuma.subarray(rowOffset + x0, rowOffset + x1 + 1),
        rowOffset + x0,
      );
    }
  }

  process(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    kickZone: HitZone,
    config: KickConfig,
    nowMs: number,
    stickMask: Uint8Array | null = null,
  ): KickMotionSample {
    if (config.mode === 'color' || width <= 2 || height <= 2) {
      this.initialized = false;
      this.lastFrameMs = null;
      return IDLE_SAMPLE;
    }

    const totalPixels = width * height;
    this.ensureCapacity(totalPixels);

    const x0 = clamp(Math.floor(kickZone.x * width), 0, width - 1);
    const x1 = clamp(Math.ceil((kickZone.x + kickZone.width) * width) - 1, x0, width - 1);
    const y0 = clamp(Math.floor(kickZone.y * height), 1, height - 2);
    const y1 = clamp(Math.ceil((kickZone.y + kickZone.height) * height) - 1, y0, height - 2);

    const yPadStart = y0 - 1;
    const yPadEnd = y1 + 1;
    const zoneKey = `${x0}:${x1}:${y0}:${y1}:${width}x${height}`;

    for (let y = yPadStart; y <= yPadEnd; y++) {
      const rowOffset = y * width;
      for (let x = x0; x <= x1; x++) {
        const idx = rowOffset + x;
        const p = idx * 4;
        this.currLuma[idx] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
      }
    }

    if (!this.initialized || this.lastZoneKey !== zoneKey) {
      this.copyRegionToPrev(x0, x1, yPadStart, yPadEnd, width);
      this.lastZoneKey = zoneKey;
      this.initialized = true;
      this.lastFrameMs = nowMs;
      return IDLE_SAMPLE;
    }

    let sumIt = 0;
    let validCount = 0;

    for (let y = y0; y <= y1; y++) {
      const rowOffset = y * width;
      for (let x = x0; x <= x1; x++) {
        const idx = rowOffset + x;
        if (stickMask !== null && stickMask[idx] === 1) continue;
        sumIt += this.currLuma[idx] - this.prevLuma[idx];
        validCount++;
      }
    }

    if (validCount < 12) {
      this.copyRegionToPrev(x0, x1, yPadStart, yPadEnd, width);
      this.lastFrameMs = nowMs;
      return IDLE_SAMPLE;
    }

    const meanIt = sumIt / validCount;
    let absItSum = 0;
    let num = 0;
    let den = 0;

    for (let y = y0; y <= y1; y++) {
      const rowOffset = y * width;
      for (let x = x0; x <= x1; x++) {
        const idx = rowOffset + x;
        if (stickMask !== null && stickMask[idx] === 1) continue;
        const it = this.currLuma[idx] - this.prevLuma[idx] - meanIt;
        const iy = (this.currLuma[idx + width] - this.currLuma[idx - width]) * 0.5;
        absItSum += it < 0 ? -it : it;
        num += it * iy;
        den += iy * iy;
      }
    }

    this.copyRegionToPrev(x0, x1, yPadStart, yPadEnd, width);

    const dtMs =
      this.lastFrameMs !== null ? clamp(nowMs - this.lastFrameMs, 10, 50) : 1000 / 60;
    const normFactor = (1000 / 60) / dtMs;
    this.lastFrameMs = nowMs;

    const rawEnergy = absItSum / validCount;
    const rawSignedFlow = -num / (den + validCount * 24);
    const energy = rawEnergy * normFactor;
    const signedFlow = rawSignedFlow * normFactor;
    const sens = clamp(Math.round(config.sensitivity), 1, 10);
    const scale = 1.65 - (sens - 1) * 0.13;

    let hit: HitEvent | null = null;
    let level = 0;
    let justHit = false;

    if (config.mode === 'stomp') {
      const flowThreshold = 0.24 * scale;
      const minEnergy = 1.8 * scale;
      const cooldownMs = 150;
      const energyGate = clamp(energy / minEnergy, 0, 1);
      level = clamp(
        (Math.max(0, signedFlow) / flowThreshold) * Math.min(1, energyGate * 1.4),
        0,
        1,
      );

      if (
        this.armed &&
        signedFlow >= flowThreshold &&
        energy >= minEnergy &&
        nowMs - this.lastHitMs >= cooldownMs
      ) {
        const velocity =
          Math.round(
            (0.3 + clamp((signedFlow - flowThreshold) / (flowThreshold * 2.2), 0, 1) * 0.7) *
              1000,
          ) / 1000;
        hit = {
          id: this.nextHitId++,
          zone: 'kick',
          tracker: 'kick-motion',
          timestampMs: nowMs,
          x: kickZone.x + kickZone.width * 0.5,
          y: kickZone.y + kickZone.height * 0.5,
          vy: Math.round(signedFlow * 100) / 100,
          velocity,
        };
        this.lastHitMs = nowMs;
        this.armed = false;
        justHit = true;
      }

      if (!justHit && (signedFlow <= -0.06 * scale || energy < minEnergy * 0.65)) {
        this.armed = true;
      }
    } else {
      const energyThreshold = 4.2 * scale;
      const cooldownMs = 165;
      level = clamp(energy / energyThreshold, 0, 1);

      if (
        this.armed &&
        energy >= energyThreshold &&
        nowMs - this.lastHitMs >= cooldownMs
      ) {
        const velocity =
          Math.round(
            (0.3 + clamp((energy - energyThreshold) / (energyThreshold * 2.2), 0, 1) * 0.7) * 1000,
          ) / 1000;
        hit = {
          id: this.nextHitId++,
          zone: 'kick',
          tracker: 'kick-motion',
          timestampMs: nowMs,
          x: kickZone.x + kickZone.width * 0.5,
          y: kickZone.y + kickZone.height * 0.5,
          vy: Math.round(energy * 100) / 100,
          velocity,
        };
        this.lastHitMs = nowMs;
        this.armed = false;
        justHit = true;
      }

      if (!justHit && energy < energyThreshold * 0.55) {
        this.armed = true;
      }
    }

    return {
      level,
      signedFlow,
      energy,
      hit,
      armed: this.armed,
    };
  }
}
