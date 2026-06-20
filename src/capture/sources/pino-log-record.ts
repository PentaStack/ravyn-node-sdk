import { Clock } from '../../foundation/clock';
import { EventContext } from '../../model/event-context';
import { LogRecord } from '../../model/log-record';
import { levelFromPinoNumber } from './pino-level';

export function isPinoLine(entry: Record<string, unknown>): boolean {
  return typeof entry.level === 'number' && 'msg' in entry;
}

export function toPinoLogRecord(
  entry: Record<string, unknown>,
  clock: Clock,
  context: EventContext
): LogRecord {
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
    source: 'pino',
    level: levelFromPinoNumber(typeof level === 'number' ? level : 30),
    timestamp: clock.now(),
    message: typeof msg === 'string' ? msg : String(msg ?? ''),
    attributes: Object.keys(rest).length > 0 ? rest : undefined,
    context,
  });
}
