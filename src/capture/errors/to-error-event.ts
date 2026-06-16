import { Clock } from '../../foundation/clock';
import { ErrorEvent } from '../../model/error-event';
import { EventContext } from '../../model/event-context';
import { parseStack } from './parse-stack';

export function toErrorEvent(
  thrown: unknown,
  fatal: boolean,
  clock: Clock,
  context: EventContext
): ErrorEvent {
  const name = thrown instanceof Error ? thrown.name : 'NonError';
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  const stack = thrown instanceof Error && thrown.stack ? parseStack(thrown.stack) : [];

  return Object.freeze({
    kind: 'error',
    timestamp: clock.now(),
    context,
    name,
    message,
    stack,
    fatal,
  });
}
