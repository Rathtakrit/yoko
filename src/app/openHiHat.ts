const SECONDS = 1.3;
/** Time constant of the ring. */
const DECAY = 0.28;
const GRAIN = 0.06;
/** The part of the closed sample, after the stick's click, that holds the cymbal's own sound. */
const RING_FROM = 0.02;
const RING_TO = 0.16;

function loudness(data: Float32Array, from: number, length: number): number {
  let sum = 0;
  for (let i = from; i < from + length; i++) sum += (data[i] ?? 0) ** 2;
  return Math.sqrt(sum / length);
}

/**
 * Makes an open hi-hat out of the closed one, so both have the same cymbals. It keeps the stick's
 * attack, then lets the cymbals ring on by overlapping short grains of the closed sample.
 */
export function ringOpen(closed: Float32Array, sampleRate: number): Float32Array<ArrayBuffer> {
  const half = Math.round((GRAIN / 2) * sampleRate);
  const from = Math.round(RING_FROM * sampleRate);
  const spread = Math.round((RING_TO - RING_FROM - GRAIN) * sampleRate);
  const out = new Float32Array(Math.round(SECONDS * sampleRate));
  const level = loudness(closed, from, half);

  for (let i = 0; i < half; i++) out[i] = (closed[i] ?? 0) * Math.cos((i / half) * (Math.PI / 2));

  let previous = 0;
  for (let start = 0, seed = 1; start < out.length; start += half) {
    // Grains start at scattered places, because a regular pattern would hum.
    seed = (seed * 48271) % 2147483647;
    let offset = seed % spread;
    if (Math.abs(offset - previous) < spread / 5) offset = (offset + spread / 2) % spread | 0;
    previous = offset;
    const gain = level / (loudness(closed, from + offset, 2 * half) || 1);
    for (let i = 0; i < 2 * half && start + i < out.length; i++) {
      const t = (start + i) / sampleRate;
      const fade = Math.exp(-t / DECAY) * Math.min(1, (SECONDS - t) / 0.1);
      out[start + i] += closed[from + offset + i] * gain * fade * Math.sin((i / (2 * half)) * Math.PI);
    }
  }
  return out;
}
