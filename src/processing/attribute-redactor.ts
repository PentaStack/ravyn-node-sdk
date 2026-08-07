import { isPlainObject } from '../foundation/is-plain-object';
import { Attributes } from '../types/attributes';

export class AttributeRedactor {
  private readonly fields: ReadonlySet<string>;

  constructor(fields: readonly string[]) {
    this.fields = new Set(fields.map((field) => field.toLowerCase()));
  }

  redact(input: Attributes): Attributes {
    const entries = Object.entries(input).map(
      ([key, value]): [string, unknown] => [
        key,
        this.isSensitive(key) ? '[REDACTED]' : this.redactValue(value),
      ]
    );
    return Object.freeze(Object.fromEntries(entries));
  }

  private isSensitive(key: string): boolean {
    const normalized = key.toLowerCase();
    if (this.fields.has(normalized)) {
      return true;
    }
    return normalized.split('.').some((segment) => this.fields.has(segment));
  }

  private redactValue(value: unknown): unknown {
    if (Array.isArray(value)) {
      return Object.freeze(value.map((element) => this.redactValue(element)));
    }
    if (isPlainObject(value)) {
      return this.redact(value);
    }
    return value;
  }
}
