import { isLogRecord } from '../../src/model/is-log-record';
import { TelemetryEvent } from '../../src/model/telemetry-event';

describe('isLogRecord', () => {
  const context = { service: 's', environment: 'e' };

  it('is true for a log event', () => {
    const event: TelemetryEvent = { kind: 'log', timestamp: 1, context };

    expect(isLogRecord(event)).toBe(true);
  });

  it('is false for a non-log event', () => {
    const event: TelemetryEvent = { kind: 'error', timestamp: 1, context };

    expect(isLogRecord(event)).toBe(false);
  });
});
