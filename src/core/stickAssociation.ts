import type {
  BlobDetectionResult,
  ColorRole,
  ColorTrackerId,
  DetectedBlob,
  TrackedMarker,
} from './types';

/** Fastest tip the tracker follows, in stage heights per second: a hard stroke close to the camera. */
const MAX_SPEED = 20;
/** Tip speed at which a miss of the prediction starts to look like a different object. */
const USUAL_SPEED = 7;
/** Slack for hand tremor and centroid noise, in stage heights. */
const BASE_REACH = 0.05;
/** How long a missing tip keeps moving on its last velocity. */
const COAST_MS = 90;
/** Strokes turn around quickly, so the extrapolated velocity fades with this time constant. */
const COAST_FADE_MS = 40;
/** After this long without a tip, its old position says nothing about where it will return. */
const FORGET_MS = 1500;

const MISS_COST = 1;
const REACQUIRE_COST = 0.55;
/** A stick not seen for long only takes a tip that the other stick could not have moved to. */
const NEW_STICK_COST = 0.8;
const MASS_WEIGHT = 0.35;
const MIN_ACQUIRE_PEAK = 0.4;
const MAX_MASS_RATIO = 4;

const STILL_RADIUS = 0.015;
/** An object that stays put this long while a newcomer moves like a stick is not a stick. */
const STILL_MS = 500;
const CHALLENGER_TRAVEL = 0.1;
const CHALLENGER_FRAMES = 5;
/** Hands move like sticks but show weaker colour, so a challenger must look as vivid. */
const CHALLENGER_VIVIDNESS = 0.75;

function createEmptyMarker(id: ColorTrackerId, role: ColorRole): TrackedMarker {
  return {
    id,
    role,
    visible: false,
    predicted: false,
    x: 0,
    y: 0,
    prevX: null,
    prevY: null,
    vx: 0,
    vy: 0,
    area: 0,
    lastSeenMs: null,
  };
}

export function createInitialMarkers(): Record<ColorTrackerId, TrackedMarker> {
  return {
    'stick-0': createEmptyMarker('stick-0', 'stick'),
    'stick-1': createEmptyMarker('stick-1', 'stick'),
    foot: createEmptyMarker('foot', 'foot'),
  };
}

/** A place where something tape-coloured has been sitting in every frame since `sinceMs`. */
interface Spot {
  x: number;
  y: number;
  sinceMs: number;
}

interface Candidate {
  blob: DetectedBlob;
  spot: Spot;
}

/** One followed tip. `x` and `y` are the last measured position, `spot` where it was resting. */
class Track {
  seenMs: number | null = null;
  x = 0;
  y = 0;
  prevX: number | null = null;
  prevY: number | null = null;
  vx = 0;
  vy = 0;
  area = 0;
  mass = 0;
  /** Vividness of the tip, averaged over the last frames. */
  peak = 0;
  frames = 0;
  spot: Spot | null = null;
  minX = 0;
  maxX = 0;
  minY = 0;
  maxY = 0;

  isActive(nowMs: number, maxGapMs: number): boolean {
    return this.seenMs !== null && nowMs - this.seenMs <= maxGapMs;
  }

  isForgotten(nowMs: number): boolean {
    return this.seenMs === null || nowMs - this.seenMs > FORGET_MS;
  }

  predict(nowMs: number): { x: number; y: number } {
    const gapMs = this.seenMs === null ? 0 : nowMs - this.seenMs;
    const seconds = (COAST_FADE_MS * (1 - Math.exp(-gapMs / COAST_FADE_MS))) / 1000;
    return {
      x: Math.min(1, Math.max(0, this.x + this.vx * seconds)),
      y: Math.min(1, Math.max(0, this.y + this.vy * seconds)),
    };
  }

  get travel(): number {
    return Math.max(this.maxX - this.minX, this.maxY - this.minY);
  }

  accept({ blob, spot }: Candidate, nowMs: number, maxGapMs: number): void {
    const gapMs = this.seenMs === null ? Infinity : nowMs - this.seenMs;
    if (gapMs > 0 && gapMs <= maxGapMs) {
      this.prevX = this.x;
      this.prevY = this.y;
      this.vx = ((blob.x - this.x) * 1000) / gapMs;
      this.vy = ((blob.y - this.y) * 1000) / gapMs;
      this.frames++;
      this.minX = Math.min(this.minX, blob.x);
      this.maxX = Math.max(this.maxX, blob.x);
      this.minY = Math.min(this.minY, blob.y);
      this.maxY = Math.max(this.maxY, blob.y);
    } else {
      this.prevX = null;
      this.prevY = null;
      this.vx = 0;
      this.vy = 0;
      this.frames = 1;
      this.minX = this.maxX = blob.x;
      this.minY = this.maxY = blob.y;
    }
    this.x = blob.x;
    this.y = blob.y;
    this.area = blob.area;
    this.mass = blob.mass;
    this.peak = this.frames === 1 ? blob.peak : this.peak + (blob.peak - this.peak) * 0.2;
    this.spot = spot;
    this.seenMs = nowMs;
  }

  toMarker(id: ColorTrackerId, role: ColorRole, nowMs: number): TrackedMarker {
    const visible = this.seenMs === nowMs;
    const predicted = !visible && this.frames > 2 && this.isActive(nowMs, COAST_MS);
    const at = predicted ? this.predict(nowMs) : this;
    return {
      id,
      role,
      visible,
      predicted,
      x: at.x,
      y: at.y,
      prevX: visible ? this.prevX : null,
      prevY: visible ? this.prevY : null,
      vx: visible || predicted ? this.vx : 0,
      vy: visible || predicted ? this.vy : 0,
      area: visible ? this.area : 0,
      lastSeenMs: this.seenMs,
    };
  }
}

function distance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Follows both stick tips and the foot marker from frame to frame. Sticks share one tape colour, so
 * identity comes from motion: each candidate is compared with where a tip should be by now, how
 * much tape it shows, and whether it was already sitting there while the tip was somewhere else.
 */
export class MarkerTrackManager {
  private sticks: [Track, Track] = [new Track(), new Track()];
  /** Follows the best leftover candidate, in case a stick was matched to something in the room. */
  private challenger = new Track();
  private foot = new Track();
  private spots: Spot[] = [];
  /** Usual amount of tape in a tip, learned while playing. */
  private tipMass: number | null = null;

  reset(): void {
    this.sticks = [new Track(), new Track()];
    this.challenger = new Track();
    this.foot = new Track();
    this.spots = [];
    this.tipMass = null;
  }

  update(
    detection: BlobDetectionResult,
    nowMs: number,
    maxGapMs = 120,
  ): Record<ColorTrackerId, TrackedMarker> {
    const candidates = this.locate(detection.sticks, nowMs);
    const [a, b] = this.sticks;

    if (a.isForgotten(nowMs) && b.isForgotten(nowMs)) {
      this.start(candidates, nowMs, maxGapMs);
    } else {
      this.follow(candidates, nowMs, maxGapMs);
    }

    if (detection.foot) {
      this.foot.accept({ blob: detection.foot, spot: { x: 0, y: 0, sinceMs: nowMs } }, nowMs, maxGapMs);
    }

    return {
      'stick-0': this.sticks[0].toMarker('stick-0', 'stick', nowMs),
      'stick-1': this.sticks[1].toMarker('stick-1', 'stick', nowMs),
      foot: this.foot.toMarker('foot', 'foot', nowMs),
    };
  }

  /** Pairs each blob with the spot it was already sitting on, or opens a new one. */
  private locate(blobs: readonly DetectedBlob[], nowMs: number): Candidate[] {
    const free = [...this.spots];
    const candidates = blobs.map((blob) => {
      const at = free.findIndex((s) => distance(s.x, s.y, blob.x, blob.y) <= STILL_RADIUS);
      const spot = at >= 0 ? free.splice(at, 1)[0] : { x: blob.x, y: blob.y, sinceMs: nowMs };
      return { blob, spot };
    });
    this.spots = candidates.map((c) => c.spot);
    return candidates;
  }

  /** Picks the two most tip-like candidates that show a similar amount of tape. Left is stick 0. */
  private start(candidates: readonly Candidate[], nowMs: number, maxGapMs: number): void {
    const vivid = candidates.filter((c) => c.blob.peak >= MIN_ACQUIRE_PEAK);
    let pair: Candidate[] = vivid.slice(0, 1);
    let best = Infinity;
    for (let i = 0; i < vivid.length; i++) {
      for (let j = i + 1; j < vivid.length; j++) {
        const cost = Math.abs(Math.log(vivid[i].blob.mass / vivid[j].blob.mass)) - vivid[j].blob.peak;
        if (cost < best) {
          best = cost;
          pair = [vivid[i], vivid[j]];
        }
      }
    }
    pair.sort((p, q) => p.blob.x - q.blob.x);
    pair.forEach((candidate, i) => this.sticks[i].accept(candidate, nowMs, maxGapMs));
  }

  private follow(candidates: readonly Candidate[], nowMs: number, maxGapMs: number): void {
    const [a, b] = this.sticks;
    const costsA = candidates.map((c) => this.cost(a, c, nowMs, maxGapMs));
    const costsB = candidates.map((c) => this.cost(b, c, nowMs, maxGapMs));

    let best = 2 * MISS_COST;
    let pickA = -1;
    let pickB = -1;
    for (let i = -1; i < candidates.length; i++) {
      const costA = i < 0 ? MISS_COST : costsA[i];
      if (costA > best) continue;
      for (let j = -1; j < candidates.length; j++) {
        if (j >= 0 && j === i) continue;
        const total = costA + (j < 0 ? MISS_COST : costsB[j]);
        if (total < best) {
          best = total;
          pickA = i;
          pickB = j;
        }
      }
    }

    const newcomer = (pickA >= 0 && a.isForgotten(nowMs)) || (pickB >= 0 && b.isForgotten(nowMs));
    if (pickA >= 0) this.accept(a, candidates[pickA], nowMs, maxGapMs);
    if (pickB >= 0) this.accept(b, candidates[pickB], nowMs, maxGapMs);
    if (newcomer && a.seenMs === nowMs && b.seenMs === nowMs && a.x > b.x) this.sticks = [b, a];

    this.challenge(candidates.filter((_, i) => i !== pickA && i !== pickB), nowMs, maxGapMs);
  }

  private accept(track: Track, candidate: Candidate, nowMs: number, maxGapMs: number): void {
    track.accept(candidate, nowMs, maxGapMs);
    const { mass, peak } = candidate.blob;
    if (peak < MIN_ACQUIRE_PEAK) return;
    this.tipMass = this.tipMass === null ? mass : this.tipMass + (mass - this.tipMass) * 0.03;
  }

  private cost(track: Track, { blob, spot }: Candidate, nowMs: number, maxGapMs: number): number {
    const elsewhere = track.seenMs !== null && spot.sinceMs < track.seenMs && spot !== track.spot;
    if (elsewhere) return Infinity;

    const ratio = this.tipMass === null ? 1 : blob.mass / this.tipMass;
    const massCost = Math.min(1, Math.abs(Math.log(ratio)) * MASS_WEIGHT);
    if (!track.isActive(nowMs, maxGapMs)) {
      const plausible = blob.peak >= MIN_ACQUIRE_PEAK && ratio < MAX_MASS_RATIO && ratio > 1 / MAX_MASS_RATIO;
      if (!plausible) return Infinity;
      if (track.isForgotten(nowMs)) return NEW_STICK_COST + massCost * 0.5;
      return REACQUIRE_COST + massCost * 0.5 + distance(blob.x, blob.y, track.x, track.y) * 0.3;
    }

    const seconds = (nowMs - track.seenMs!) / 1000;
    const moved = distance(blob.x, blob.y, track.x, track.y);
    if (moved > BASE_REACH + MAX_SPEED * seconds) return Infinity;
    const at = track.predict(nowMs);
    const offPrediction = distance(blob.x, blob.y, at.x, at.y);
    const surprise = Math.min(offPrediction, moved + 0.02) / (BASE_REACH + USUAL_SPEED * seconds);
    // A long jump is unlikely but possible, so it costs less than losing the tip.
    return Math.min(surprise, 0.5 + surprise * 0.1) + massCost;
  }

  /** Hands a stick over when it is stuck on something still while a leftover blob is playing. */
  private challenge(leftovers: readonly Candidate[], nowMs: number, maxGapMs: number): void {
    const rival = this.challenger;
    let best: Candidate | null = null;
    let bestCost = MISS_COST;
    for (const candidate of leftovers) {
      if (candidate.blob.peak < MIN_ACQUIRE_PEAK) continue;
      const cost = this.cost(rival, candidate, nowMs, maxGapMs);
      if (cost < bestCost) {
        best = candidate;
        bestCost = cost;
      }
    }
    if (!best) return;
    rival.accept(best, nowMs, maxGapMs);
    if (rival.frames < CHALLENGER_FRAMES || rival.travel < CHALLENGER_TRAVEL) return;

    const stuck = this.sticks.findIndex(
      (s) =>
        rival.peak >= s.peak * CHALLENGER_VIVIDNESS &&
        (!s.isActive(nowMs, maxGapMs) || (s.spot !== null && nowMs - s.spot.sinceMs > STILL_MS)),
    );
    if (stuck < 0) return;
    this.sticks[stuck] = rival;
    this.tipMass = rival.mass;
    this.challenger = new Track();
  }
}
