import { format } from 'node:util';
import { guard } from '../../foundation/guard';
import { Clock } from '../../foundation/clock';
import { Diagnostics } from '../../foundation/diagnostics';
import { LogRecord } from '../../model/log-record';
import { Sink } from '../sink';
import { WriteGuard } from '../write-guard';
import { BaseLogSource } from '../base-log-source';
import { LogLevel } from '../../types/log-level';
import { ConsoleMethods } from '../../types/console-methods';
import {
  ConsoleMethod,
  consoleMethodLevels,
  consoleMethods,
} from '../../constants/console-method-levels';

export class ConsoleSource extends BaseLogSource {
  readonly name = 'console';
  private readonly view: ConsoleMethods = console;
  private readonly originals = new Map<
    ConsoleMethod,
    (...parts: unknown[]) => void
  >();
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
    for (const method of consoleMethods) {
      const original = this.view[method];
      this.originals.set(method, original);
      this.view[method] = (...parts: unknown[]): void => {
        guard(
          () =>
            this.sink.emit(
              this.toLogRecord(parts, consoleMethodLevels[method])
            ),
          (error) => this.diagnostics.record(error)
        );
        this.forward(original, parts);
      };
    }
  }

  protected doDispose(): void {
    for (const [method, original] of this.originals) {
      this.view[method] = original;
    }
    this.originals.clear();
  }

  private forward(
    original: (...parts: unknown[]) => void,
    parts: unknown[]
  ): void {
    if (this.writeGuard !== undefined) {
      this.writeGuard.active = true;
    }
    try {
      original.apply(console, parts);
    } finally {
      if (this.writeGuard !== undefined) {
        this.writeGuard.active = false;
      }
    }
  }

  private toLogRecord(parts: unknown[], level: LogLevel): LogRecord {
    return Object.freeze({
      kind: 'log',
      source: this.name,
      level,
      timestamp: this.clock.now(),
      message: format(...parts),
      attributes: undefined,
      context: { service: this.service, environment: this.environment },
    });
  }
}
