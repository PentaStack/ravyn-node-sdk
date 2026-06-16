import { toErrorEvent } from '../../../src/capture/errors/to-error-event';
import { EventContext } from '../../../src/model/event-context';

const context: EventContext = { service: 'test-svc', environment: 'test' };
const clock = { now: () => 1000 };

describe('toErrorEvent', () => {
  it('converts a thrown Error into a well-formed ErrorEvent', () => {
    const error = new Error('boom');
    const event = toErrorEvent(error, true, clock, context);

    expect(event.kind).toBe('error');
    expect(event.name).toBe('Error');
    expect(event.message).toBe('boom');
    expect(event.fatal).toBe(true);
    expect(event.timestamp).toBe(1000);
    expect(event.context).toBe(context);
    expect(Array.isArray(event.stack)).toBe(true);
  });

  it('converts a thrown string into a NonError event with empty stack', () => {
    const event = toErrorEvent('something went wrong', false, clock, context);

    expect(event.name).toBe('NonError');
    expect(event.message).toBe('something went wrong');
    expect(event.stack).toEqual([]);
    expect(event.fatal).toBe(false);
  });

  it('converts a thrown plain object into a NonError event, stringifying via String()', () => {
    const event = toErrorEvent({ code: 42 }, false, clock, context);

    expect(event.name).toBe('NonError');
    expect(event.message).toBe('[object Object]');
    expect(event.stack).toEqual([]);
  });

  it('is frozen', () => {
    const event = toErrorEvent(new Error('x'), false, clock, context);
    expect(Object.isFrozen(event)).toBe(true);
  });
});
