import { isPlainObject } from '../foundation/is-plain-object';
import { isLogRecord } from '../model/is-log-record';
import { TelemetryEvent } from '../model/telemetry-event';
import { Attributes } from '../types/attributes';
import { Processor } from './processor';

export class PiiRedactor implements Processor {
  private readonly fields: ReadonlySet<string>;

  constructor(fields: readonly string[]) {
    this.fields = new Set(fields.map((field) => field.toLowerCase()));
  }

  process(event: TelemetryEvent): TelemetryEvent {
    if (!isLogRecord(event) || event.attributes === undefined) {
      return event;
    }
    return Object.freeze({ ...event, attributes: this.redactObject(event.attributes) });
  }

  private redactObject(input: Attributes): Attributes {
    const redacted = Object.entries(input).map(
      ([key, value]): [string, unknown] => [
        key,
        this.isSensitive(key) ? '[REDACTED]' : this.redactValue(value),
      ]
    );
    return Object.freeze(Object.fromEntries(redacted));
  }

  private isSensitive(key: string): boolean {
    return this.fields.has(key.toLowerCase());
  }

  private redactValue(value: unknown): unknown {
    if (Array.isArray(value)) {
      return Object.freeze(value.map((element) => this.redactValue(element)));
    }
    if (isPlainObject(value)) {
      return this.redactObject(value);
    }
    return value;
  }
}
