export class Batcher {
  private pending = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly maxBatchSize: number,
    private readonly flushIntervalMs: number,
    private readonly onFlush: () => void
  ) {}

  add(): void {
    this.pending += 1;
    if (this.timer === undefined) {
      this.timer = setTimeout(() => this.fire(), this.flushIntervalMs);
    }
    if (this.pending >= this.maxBatchSize) {
      this.fire();
    }
  }

  clear(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.pending = 0;
  }

  private fire(): void {
    this.clear();
    this.onFlush();
  }
}
