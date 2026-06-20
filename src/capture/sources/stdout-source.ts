import fs from 'node:fs';
import { guard } from '../../foundation/guard';
import { parseJsonObject } from '../../foundation/parse-json-object';
import { Clock } from '../../foundation/clock';
import { Diagnostics } from '../../foundation/diagnostics';
import { LogRecord } from '../../model/log-record';
import { Sink } from '../sink';
import { WriteGuard } from '../write-guard';
import { BaseLogSource } from '../base-log-source';
import { RawWrite } from '../../types/raw-write';
import { isPinoLine, toPinoLogRecord } from './pino-log-record';

function isWinstonLine(parsed: Record<string, unknown>): boolean {
  return 'message' in parsed && 'level' in parsed;
}

function decodePayload(payload: unknown): string | undefined {
  if (typeof payload === 'string') {
    return payload;
  }
  if (ArrayBuffer.isView(payload)) {
    return Buffer.from(
      payload.buffer,
      payload.byteOffset,
      payload.byteLength
    ).toString('utf8');
  }
  return undefined;
}

export class StdoutSource extends BaseLogSource {
  readonly name = 'stdout';
  private original!: typeof process.stdout.write;
  private forwardWrite!: typeof process.stdout.write;
  private stdoutFd: number | undefined;
  private originalFsWrite: typeof fs.write | undefined;
  private originalFsWriteSync: typeof fs.writeSync | undefined;
  private reentrant = false;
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
      this.reentrant = true;
      try {
        if (typeof encodingOrCallback === 'function') {
          return this.forwardWrite(chunk, encodingOrCallback);
        }
        return this.forwardWrite(chunk, encodingOrCallback, callback);
      } finally {
        this.reentrant = false;
      }
    };
    this.patchFsWrites();
  }

  protected doDispose(): void {
    process.stdout.write = this.original;
    if (this.originalFsWrite !== undefined) {
      fs.write = this.originalFsWrite;
    }
    if (this.originalFsWriteSync !== undefined) {
      fs.writeSync = this.originalFsWriteSync;
    }
  }

  private patchFsWrites(): void {
    const fd = process.stdout.fd;
    if (typeof fd !== 'number') {
      return;
    }
    this.stdoutFd = fd;
    this.originalFsWrite = fs.write;
    this.originalFsWriteSync = fs.writeSync;
    const forwardAsync = this.originalFsWrite as unknown as RawWrite;
    const forwardSync = this.originalFsWriteSync as unknown as RawWrite;
    fs.write = ((...args: unknown[]): unknown =>
      this.interceptFsWrite(forwardAsync, args)) as unknown as typeof fs.write;
    fs.writeSync = ((...args: unknown[]): unknown =>
      this.interceptFsWrite(
        forwardSync,
        args
      )) as unknown as typeof fs.writeSync;
  }

  private interceptFsWrite(forward: RawWrite, args: unknown[]): unknown {
    this.observeFsWrite(args);
    return forward.apply(fs, args);
  }

  private observeFsWrite(args: unknown[]): void {
    if (this.reentrant || args[0] !== this.stdoutFd) {
      return;
    }
    if (this.writeGuard !== undefined && this.writeGuard.active) {
      return;
    }
    const text = decodePayload(args[1]);
    if (text === undefined) {
      return;
    }
    this.reentrant = true;
    try {
      guard(
        () => this.onWrite(text),
        (error) => this.diagnostics.record(error)
      );
    } finally {
      this.reentrant = false;
    }
  }

  private onWrite(text: string): void {
    const parsed = parseJsonObject(text.trim());
    if (parsed !== null) {
      if (isPinoLine(parsed)) {
        this.sink.emit(
          toPinoLogRecord(parsed, this.clock, {
            service: this.service,
            environment: this.environment,
          })
        );
        return;
      }
      if (isWinstonLine(parsed)) {
        return;
      }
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
