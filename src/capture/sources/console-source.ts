import { Clock } from '../../foundation/clock';
import { Diagnostics } from '../../foundation/diagnostics';
import { guard } from '../../foundation/guard';
import { LogRecord } from '../../model/log-record';
import { LogSource } from '../log-source';
import { Sink } from '../sink';

export class ConsoleSource implements LogSource {
  readonly name = 'console';
  private original: typeof console.log | undefined;

  constructor(
    private readonly sink: Sink,
    private readonly clock: Clock,
    private readonly service: string,
    private readonly environment: string,
    private readonly diagnostics: Diagnostics
  ) {}

  install(): void {
    const original = console.log.bind(console);
    this.original = original;
    console.log = (...parts: unknown[]): void => {
      guard(
        () => this.sink.emit(this.toLogRecord(parts)),
        (error) => this.diagnostics.record(error)
      );
      original(...parts);
    };
  }

  dispose(): void {
    if (this.original) {
      console.log = this.original;
      this.original = undefined;
    }
  }

  private toLogRecord(parts: unknown[]): LogRecord {
    return {
      kind: 'log',
      timestamp: this.clock.now(),
      message: parts.map((part) => String(part)).join(' '),
      context: { service: this.service, environment: this.environment },
    };
  }
}
