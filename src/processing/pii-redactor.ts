import { hasAttributes } from '../model/has-attributes';
import { TelemetryEvent } from '../model/telemetry-event';
import { AttributeRedactor } from './attribute-redactor';
import { Processor } from './processor';

export class PiiRedactor implements Processor {
  constructor(private readonly redactor: AttributeRedactor) {}

  process(event: TelemetryEvent): TelemetryEvent {
    if (!hasAttributes(event)) {
      return event;
    }
    return Object.freeze({
      ...event,
      attributes: this.redactor.redact(event.attributes),
    });
  }
}
