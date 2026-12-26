/** Tip speed of a hard stroke before the player has shown one, in stage heights per second. */
const USUAL_HARD = 4.5;
/** The slowest hard stroke, as a share of the usual one. */
const SLOWEST_HARD = 0.55;
/** Hard strokes teach quickly. Quiet passages barely lower the bar, so they stay quiet. */
const LOUDER_RATE = 0.5;
const QUIETER_RATE = 0.004;

/**
 * Turns strike speed into a level from 0 to 1. A player far from the camera moves fewer stage
 * heights per second, so the level is relative to how hard this player has been hitting.
 */
export class StrikeDynamics {
  private hard: number;

  constructor(private readonly usualHard = USUAL_HARD) {
    this.hard = usualHard;
  }

  reset(): void {
    this.hard = this.usualHard;
  }

  level(speed: number): number {
    const v = Math.abs(speed);
    if (!Number.isFinite(v)) return 1;
    const rate = v > this.hard ? LOUDER_RATE : QUIETER_RATE;
    this.hard = Math.max(this.usualHard * SLOWEST_HARD, this.hard + (v - this.hard) * rate);
    return Math.min(1, v / this.hard);
  }
}
