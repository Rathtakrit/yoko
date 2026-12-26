import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/parity.json';
import { runClip, runLeg, runPlay, type ParityFixture } from '../parity';

const { clips, plays, legs } = fixture as unknown as ParityFixture;

/**
 * The native app checks itself against the same file. When a tracking change is meant to alter
 * these results, run `npm run score -- --fixture src/bench/fixtures/parity.json` and copy the file
 * to the native repository together with the matching change.
 */
describe('results shared with the native app', () => {
  it.each(clips.map((clip) => [clip.name, clip] as const))('detects, tracks and plays: %s', (_, clip) => {
    expect(runClip(clip)).toEqual(clip);
  });

  it.each(plays.map((play) => [play.name, play] as const))('tracks and plays: %s', (_, play) => {
    expect(runPlay(play)).toEqual(play);
  });

  it.each(legs.map((leg) => [leg.name, leg] as const))('hears the kick: %s', (_, leg) => {
    expect(runLeg(leg)).toEqual(leg);
  });
});
