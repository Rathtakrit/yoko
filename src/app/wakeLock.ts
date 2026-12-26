export class ScreenWakeLock {
  private lock?: WakeLockSentinel;
  private pending = false;
  private live = false;

  constructor(private readonly api: WakeLock | undefined = navigator.wakeLock) {
    document.addEventListener('visibilitychange', () => this.update(this.live));
  }

  async update(live: boolean): Promise<void> {
    this.live = live;
    if (!this.api) return;
    if (!live || document.hidden) {
      const lock = this.lock;
      this.lock = undefined;
      await lock?.release().catch(() => {});
      return;
    }
    if (this.pending || (this.lock && !this.lock.released)) return;
    this.pending = true;
    try {
      const lock = await this.api.request('screen');
      if (!this.live || document.hidden) await lock.release();
      else this.lock = lock;
    } catch {
      // Battery saver and browser policies can deny a wake lock.
    } finally {
      this.pending = false;
    }
  }
}
