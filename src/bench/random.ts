/** Seeded generator, so a scenario renders the same frames on every run. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(random: () => number): number {
  const u = Math.max(1e-9, random());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

const NOISE_SIZE = 8192;

/** Unit noise that callers read from a random offset, which is far cheaper than drawing per pixel. */
export function createNoiseTable(random: () => number): Float32Array {
  return Float32Array.from({ length: NOISE_SIZE }, () => gaussian(random));
}
