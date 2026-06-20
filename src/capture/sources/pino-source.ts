import { guard } from '../../foundation/guard';
import { LogRecord } from '../../model/log-record';
import { BaseLogSource } from '../base-log-source';
import { levelFromPinoNumber } from './pino-level';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseJson(chunk: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(chunk);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export class PinoSource extends BaseLogSource {
  readonly name = 'pino';

  write(chunk: string): void {
    if (!this.isInstalled()) {
      return;
    }
    guard(
      () => {
        const parsed = tryParseJson(chunk);
        if (parsed === null) {
          return;
        }
        this.sink.emit(this.toLogRecord(parsed));
      },
      (error) => this.diagnostics.record(error)
    );
  }

  protected doInstall(): void {}

  protected doDispose(): void {}

  private toLogRecord(entry: Record<string, unknown>): LogRecord {
    const {
      msg,
      time: _time,
      pid: _pid,
      hostname: _hostname,
      level,
      ...rest
    } = entry;
    return Object.freeze({
      kind: 'log',
      source: this.name,
      level: levelFromPinoNumber(typeof level === 'number' ? level : 30),
      timestamp: this.clock.now(),
      message: typeof msg === 'string' ? msg : String(msg ?? ''),
      attributes: Object.keys(rest).length > 0 ? rest : undefined,
      context: { service: this.service, environment: this.environment },
    });
  }
}
