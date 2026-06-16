import { FakeProcessSignals } from './fake-process-signals';

describe('FakeProcessSignals', () => {
  it('invokes a handler added for a signal when triggered', () => {
    const signals = new FakeProcessSignals();
    const handler = jest.fn();

    signals.add('SIGTERM', handler);
    signals.trigger('SIGTERM');

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('does not invoke a handler after it is removed', () => {
    const signals = new FakeProcessSignals();
    const handler = jest.fn();

    signals.add('SIGTERM', handler);
    signals.remove('SIGTERM', handler);
    signals.trigger('SIGTERM');

    expect(handler).not.toHaveBeenCalled();
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });
});
