import { isPlainObject } from '../foundation/is-plain-object';
import { Attributes } from '../types/attributes';
import { TelemetryEvent } from './telemetry-event';

export function hasAttributes(
  event: TelemetryEvent
): event is TelemetryEvent & { attributes: Attributes } {
  return 'attributes' in event && isPlainObject(event.attributes);
}
