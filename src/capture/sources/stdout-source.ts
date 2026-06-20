import { guard } from '../../foundation/guard';
import { Clock } from '../../foundation/clock';
import { Diagnostics } from '../../foundation/diagnostics';
import { LogRecord } from '../../model/log-record';
import { Sink } from '../sink';
import { WriteGuard } from '../write-guard';
import { BaseLogSource } from '../base-log-source';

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

function isStructuredLogLine(parsed: Record<string, unknown>): boolean {
  return 'msg' in parsed || ('message' in parsed && 'level' in parsed);
}

export class StdoutSource extends BaseLogSource {
  readonly name = 'stdout';
  private original!: typeof process.stdout.write;
  private forwardWrite!: typeof process.stdout.write;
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
    this.original = process.stdout.write;
    this.forwardWrite = this.original.bind(process.stdout);
    process.stdout.write = (
      chunk: string | Uint8Array,
      encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
      callback?: (error?: Error | null) => void
    ): boolean => {
      if (this.writeGuard === undefined || !this.writeGuard.active) {
        guard(
          () =>
            this.onWrite(
              typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
            ),
          (error) => this.diagnostics.record(error)
        );
      }
      if (typeof encodingOrCallback === 'function') {
        return this.forwardWrite(chunk, encodingOrCallback);
      }
      return this.forwardWrite(chunk, encodingOrCallback, callback);
    };
  }

  protected doDispose(): void {
    process.stdout.write = this.original;
  }

  private onWrite(text: string): void {
    const parsed = tryParseJson(text.trim());
    if (parsed !== null && isStructuredLogLine(parsed)) {
      return;
    }
    this.sink.emit(this.toLogRecord(text));
  }

  private toLogRecord(text: string): LogRecord {
    return Object.freeze({
      kind: 'log',
      source: this.name,
      level: 'info',
      timestamp: this.clock.now(),
      message: text.trimEnd(),
      context: { service: this.service, environment: this.environment },
    });
  }
}
