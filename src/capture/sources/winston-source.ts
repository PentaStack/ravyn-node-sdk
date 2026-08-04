import type Transport from 'winston-transport';
import { Clock } from '../../foundation/clock';
import { Diagnostics } from '../../foundation/diagnostics';
import { guard } from '../../foundation/guard';
import { LogRecord } from '../../model/log-record';
import { LogSource } from '../log-source';
import { Sink } from '../sink';
import { levelFromWinstonName } from './winston-level';

// A Winston transport that forwards logged lines into the SDK sink.
export type WinstonSource = Transport &
  LogSource & {
    log(info: Record<string, unknown>, callback: () => void): void;
  };

type TransportConstructor = new () => Transport;

// winston-transport is an optional peer. Importing it statically would load it (and
// crash) for apps that don't use winston, so resolve it lazily — only ever called
// once winston itself is detected, and winston depends on winston-transport.
function resolveTransport(): TransportConstructor {
  const mod: unknown = require('winston-transport');
  const candidate = (mod as { default?: unknown }).default ?? mod;
  return candidate as TransportConstructor;
}

export function createWinstonSource(
  sink: Sink,
  clock: Clock,
  service: string,
  environment: string,
  diagnostics: Diagnostics,
): WinstonSource | undefined {
  return guard(() => {
    const TransportCtor = resolveTransport();

    class WinstonSourceImpl extends TransportCtor implements LogSource {
      readonly name = 'winston';
      private installed = false;

      install(): void {
        if (this.installed) {
          diagnostics.warn(`${this.name} source already installed — skipping`);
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
            () => sink.emit(this.toLogRecord(info)),
            (error) => diagnostics.record(error),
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
          timestamp: clock.now(),
          message: typeof message === 'string' ? message : String(message ?? ''),
          attributes,
          context: { service, environment },
        });
      }
    }

    return new WinstonSourceImpl() as WinstonSource;
  });
}
