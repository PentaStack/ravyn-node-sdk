export class Batcher {
  private pending = 0;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly maxBatchSize: number,
    private readonly flushIntervalMs: number,
    private readonly onFlush: () => void
  ) {}

  add(): void {
    if (this.stopped) {
      return;
    }
    this.pending += 1;
    if (this.pending >= this.maxBatchSize) {
      this.fire();
      return;
    }
    if (this.timer === undefined) {
      this.timer = setTimeout(() => this.fire(), this.flushIntervalMs);
    }
  }

  clear(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.pending = 0;
  }

  stop(): void {
    this.stopped = true;
    this.clear();
  }

  private fire(): void {
    this.clear();
    this.onFlush();
  }
}
