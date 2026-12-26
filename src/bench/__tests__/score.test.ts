import { describe, expect, it } from 'vitest';
import type { ZoneId } from '../../core';
import { tipAt } from '../motion';
import { createPipeline, type Pipeline } from '../pipeline';
import { listFrames, SceneRenderer } from '../render';
import { bright, heldOutScenarios, tuningScenarios } from '../scenarios';
import { runScenario, scoreHits, scoreTips } from '../score';

const beat = (atMs: number, zone: ZoneId = 'snare', speed = 2) => ({ atMs, zone, speed });
const hit = (soundMs: number, zone: ZoneId = 'snare', speed = 2) => ({ soundMs, zone, speed });

const groove = tuningScenarios().find((s) => s.name === 'groove 60 fps')!;

/** Green tape pixels in one frame: how many, how vivid the best one is, and their centre height. */
function greenTape(rgba: Uint8ClampedArray, width: number) {
  let count = 0;
  let vivid = 0;
  let sumY = 0;
  for (let p = 0; p < rgba.length; p += 4) {
    const excess = rgba[p + 1] - Math.max(rgba[p], rgba[p + 2]);
    if (excess < 40) continue;
    count++;
    vivid = Math.max(vivid, excess);
    sumY += Math.floor(p / 4 / width) + 0.5;
  }
  return { count, vivid, y: sumY / count };
}

describe('scoreHits', () => {
  it('separates missed, doubled and ghost hits', () => {
    const score = scoreHits([beat(1000), beat(2000), beat(3000)], [hit(1010), hit(1090), hit(2010), hit(4000)]);
    expect(score).toMatchObject({ played: 3, matched: 2, missed: 1, doubles: 1, ghosts: 1, biasMs: 10 });
  });

  it('does not credit a hit on the wrong drum', () => {
    expect(scoreHits([beat(1000, 'snare')], [hit(1000, 'hihat')])).toMatchObject({ matched: 0, missed: 1, ghosts: 1 });
  });

  it('reports a steady delay as bias and uneven timing as spread', () => {
    const beats = [1000, 2000, 3000, 4000, 5000].map((t) => beat(t));
    expect(scoreHits(beats, beats.map((b) => hit(b.atMs + 40)))).toMatchObject({ biasMs: 40, spreadMs: 0 });
    const uneven = [0, 40, 0, 40, 0].map((late, i) => hit(beats[i].atMs + late));
    expect(scoreHits(beats, uneven).spreadMs).toBe(40);
  });
});

describe('scoreTips', () => {
  const left = { x: 0.2, y: 0.5, hidden: false };
  const right = { x: 0.8, y: 0.5, hidden: false };
  const at = (x: number) => ({ shown: true, x, y: 0.5 });
  const lost = { shown: false, x: 0, y: 0 };

  it('counts one swap when the markers trade sticks and stay traded', () => {
    const straight = [at(0.2), at(0.8)];
    const crossed = [at(0.8), at(0.2)];
    const samples = [straight, crossed, crossed].map((reports, i) => ({ nowMs: i * 16, truth: [left, right], reports }));
    expect(scoreTips(samples, 1)).toMatchObject({ visible: 6, found: 6, swaps: 1, ghosts: 0 });
  });

  it('counts a marker on nothing as a ghost and times how long a lost tip stays lost', () => {
    const samples = [
      { nowMs: 0, truth: [left, right], reports: [at(0.2), at(0.8)] },
      { nowMs: 20, truth: [left, right], reports: [at(0.2), at(0.5)] },
      { nowMs: 40, truth: [left, right], reports: [at(0.2), lost] },
      { nowMs: 60, truth: [left, right], reports: [at(0.2), at(0.8)] },
    ];
    expect(scoreTips(samples, 1)).toMatchObject({ visible: 8, found: 6, ghosts: 1, worstReacquireMs: 40 });
  });

  it('does not ask for a tip that a hand is covering', () => {
    const samples = [{ nowMs: 0, truth: [left, { ...right, hidden: true }], reports: [at(0.2), lost] }];
    expect(scoreTips(samples, 1)).toMatchObject({ visible: 1, found: 1 });
  });
});

describe('SceneRenderer', () => {
  it('renders the same bytes for the same seed', () => {
    const frame = listFrames(groove.scene)[90];
    const first = new SceneRenderer(groove.scene, 160, 120).render(frame).slice();
    expect(new SceneRenderer(groove.scene, 160, 120).render(frame)).toEqual(first);
  });

  it('draws the tape where the truth says the tip is', () => {
    const scene = { ...groove.scene, camera: bright(120), sticks: [groove.scene.sticks[0], { strokes: [], rest: { x: 0.6, y: -1 } }] as const };
    const renderer = new SceneRenderer(scene, 320, 480);
    for (const frame of listFrames(scene).filter((_, i) => i % 40 === 20)) {
      const { y } = greenTape(renderer.render(frame), 320);
      expect(Math.abs(y / 480 - tipAt(scene.sticks[0], frame.midMs).y)).toBeLessThan(0.008);
    }
  });

  it('smears a moving tip into a longer, paler streak when the shutter stays open', () => {
    const strike = groove.scene.sticks[0].strokes[4].atMs - 12;
    const tape = [2, 28].map((exposureMs) => {
      const scene = { ...groove.scene, camera: { ...bright(30), exposureMs }, sticks: [groove.scene.sticks[0], { strokes: [], rest: { x: 0.6, y: -1 } }] as const };
      return greenTape(new SceneRenderer(scene, 160, 120).render({ index: 0, midMs: strike, nowMs: strike }), 160);
    });
    expect(tape[1].vivid).toBeLessThan(tape[0].vivid * 0.8);
  });
});

describe('runScenario', () => {
  it('gives a tracker that reads the truth a perfect score', () => {
    const { scene } = groove;
    const frames = listFrames(scene);
    const beats = scene.sticks.flatMap((s) => s.strokes).sort((a, b) => a.atMs - b.atMs);
    const oracle = (): Pipeline => {
      let index = 0;
      let next = 0;
      return {
        calibrate() {},
        frame(_rgba, nowMs) {
          const { midMs } = frames[index++];
          const hits = [];
          while (next < beats.length && beats[next].atMs <= nowMs) hits.push({ zone: beats[next].zone!, soundMs: beats[next++].atMs, speed: 1 });
          return { tips: scene.sticks.map((s) => ({ shown: true, ...tipAt(s, midMs) })), hits };
        },
      };
    };
    const score = runScenario(groove, oracle);
    expect(score.tips).toMatchObject({ found: score.tips.visible, p95Error: 0, ghosts: 0, swaps: 0 });
    expect(score.sticks).toMatchObject({ played: 20, matched: 20, doubles: 0, ghosts: 0, biasMs: 0, spreadMs: 0 });
  });

  it('keeps the shipped tracker clean on an ordinary groove', () => {
    const score = runScenario(groove, createPipeline);
    expect(score.tips.found / score.tips.visible).toBeGreaterThan(0.99);
    expect(score.sticks).toMatchObject({ matched: 20, doubles: 0, ghosts: 0 });
  });

  it('keeps every scenario name unique, because runs are compared by name', () => {
    const names = [...tuningScenarios(), ...heldOutScenarios()].map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
