import { EventContext } from '../../src/model/event-context';

describe('EventContext', () => {
  it('carries optional traceId, spanId, and release', () => {
    const context: EventContext = {
      service: 'checkout',
      environment: 'test',
      release: '1.2.3',
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
    };

    expect(context.release).toBe('1.2.3');
    expect(context.traceId).toHaveLength(32);
    expect(context.spanId).toHaveLength(16);
  });

  it('is valid with only the required fields (the new fields are optional)', () => {
    const context: EventContext = { service: 'checkout', environment: 'test' };

    expect(context.traceId).toBeUndefined();
    expect(context.spanId).toBeUndefined();
    expect(context.release).toBeUndefined();
  });
});
