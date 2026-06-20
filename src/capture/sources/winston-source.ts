import Transport from 'winston-transport';
import { Clock } from '../../foundation/clock';
import { Diagnostics } from '../../foundation/diagnostics';
import { guard } from '../../foundation/guard';
import { LogRecord } from '../../model/log-record';
import { LogSource } from '../log-source';
import { Sink } from '../sink';
import { levelFromWinstonName } from './winston-level';

export class WinstonSource extends Transport implements LogSource {
  readonly name = 'winston';
  private installed = false;

  constructor(
    private readonly sink: Sink,
    private readonly clock: Clock,
    private readonly service: string,
    private readonly environment: string,
    private readonly diagnostics: Diagnostics
  ) {
    super();
  }

  install(): void {
    if (this.installed) {
      this.diagnostics.warn(`${this.name} source already installed — skipping`);
      return;
    }
    this.installed = true;
  }

  dispose(): void {
    if (!this.installed) return;
    this.installed = false;
  }

  log(info: Record<string, unknown>, callback: () => void): void {
    if (this.installed) {
      guard(
        () => this.sink.emit(this.toLogRecord(info)),
        (error) => this.diagnostics.record(error)
      );
    }
    callback();
    this.emit('logged', info);
  }

  private toLogRecord(info: Record<string, unknown>): LogRecord {
    const { message, level, splat: _splat, ...rest } = info;
    const stringEntries = Object.entries(rest);
    const attributes: Record<string, unknown> | undefined =
      stringEntries.length > 0 ? Object.fromEntries(stringEntries) : undefined;
    return Object.freeze({
      kind: 'log',
      source: this.name,
      level: levelFromWinstonName(typeof level === 'string' ? level : 'info'),
      timestamp: this.clock.now(),
      message: typeof message === 'string' ? message : String(message ?? ''),
      attributes,
      context: { service: this.service, environment: this.environment },
    });
  }
}
