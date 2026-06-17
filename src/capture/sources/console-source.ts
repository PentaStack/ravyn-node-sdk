import { guard } from '../../foundation/guard';
import { Clock } from '../../foundation/clock';
import { Diagnostics } from '../../foundation/diagnostics';
import { LogRecord } from '../../model/log-record';
import { Sink } from '../sink';
import { WriteGuard } from '../write-guard';
import { BaseLogSource } from '../base-log-source';

export class ConsoleSource extends BaseLogSource {
  readonly name = 'console';
  private original!: typeof console.log;
  private readonly writeGuard: WriteGuard | undefined;

  constructor(
    sink: Sink,
    clock: Clock,
    service: string,
    environment: string,
    diagnostics: Diagnostics,
    writeGuard?: WriteGuard
  ) {
    super(sink, clock, service, environment, diagnostics);
    this.writeGuard = writeGuard;
  }

  protected doInstall(): void {
    this.original = console.log.bind(console);
    console.log = (...parts: unknown[]): void => {
      guard(
        () => this.sink.emit(this.toLogRecord(parts)),
        (error) => this.diagnostics.record(error)
      );
      if (this.writeGuard !== undefined) {
        this.writeGuard.active = true;
      }
      try {
        this.original(...parts);
      } finally {
        if (this.writeGuard !== undefined) {
          this.writeGuard.active = false;
        }
      }
    };
  }

  protected doDispose(): void {
    console.log = this.original;
  }

  private toLogRecord(parts: unknown[]): LogRecord {
    return Object.freeze({
      kind: 'log',
      source: this.name,
      timestamp: this.clock.now(),
      message: parts.map((part) => String(part)).join(' '),
      attributes: undefined,
      context: { service: this.service, environment: this.environment },
    });
  }
}
