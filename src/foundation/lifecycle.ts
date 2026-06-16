import { Diagnostics } from './diagnostics';
import { guardAsync } from './guard';
import { ProcessSignals } from './process-signals';

export class Lifecycle {
  private pending: Promise<void> | undefined;
  private readonly onSignal = (): void => {
    void this.shutdown();
  };

  constructor(
    private readonly signals: NodeJS.Signals[],
    private readonly registrar: ProcessSignals,
    private readonly flush: () => Promise<void>,
    private readonly timeoutMs: number,
    private readonly stopAccepting: () => void,
    private readonly stopProcessing: () => void,
    private readonly diagnostics: Diagnostics
  ) {}

  install(): void {
    for (const signal of this.signals) {
      this.registrar.add(signal, this.onSignal);
    }
  }

  shutdown(): Promise<void> {
    if (this.pending === undefined) {
      this.pending = this.run();
    }
    return this.pending;
  }

  private async run(): Promise<void> {
    await guardAsync(
      () => this.drain(),
      (error) => this.diagnostics.record(error)
    );
  }

  private async drain(): Promise<void> {
    this.stopAccepting();
    await this.boundedDrain();
    this.stopProcessing();
    for (const signal of this.signals) {
      this.registrar.remove(signal, this.onSignal);
    }
  }

  private async boundedDrain(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.timeoutMs);
    });
    try {
      await Promise.race([this.flush(), timeout]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}
