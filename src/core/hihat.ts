import type { HitZone, ZoneId } from './types';

/** Share of the hi-hat zone that plays open. */
const OPEN_SHARE = 0.4;

/**
 * The strip of the hi-hat zone that plays open. It is the side away from the snare, where a
 * hi-hat's edge would be, so that quick closed strokes next to the snare stay closed.
 */
export function openHiHatStrip(zones: Record<ZoneId, HitZone>): { x: number; width: number } {
  const { hihat, snare } = zones;
  const width = hihat.width * OPEN_SHARE;
  const snareOnRight = snare.x + snare.width / 2 >= hihat.x + hihat.width / 2;
  return { x: snareOnRight ? hihat.x : hihat.x + hihat.width - width, width };
}

export function strikesOpenHiHat(x: number, zones: Record<ZoneId, HitZone>): boolean {
  const strip = openHiHatStrip(zones);
  return x >= strip.x && x <= strip.x + strip.width;
}
