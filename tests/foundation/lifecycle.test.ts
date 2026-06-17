import { Lifecycle } from '../../src/foundation/lifecycle';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { testDiagnostics } from '../support/fake-diagnostics';

const SIGNALS: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

describe('Lifecycle', () => {
  it('drains on a signal in order: stop accepting, flush, stop processing', async () => {
    const order: string[] = [];
    const signals = new FakeProcessSignals();
    const flush = jest.fn(async () => {
      order.push('flush');
    });
    const lifecycle = new Lifecycle(
      SIGNALS,
      signals,
      flush,
      5000,
      () => order.push('stopAccepting'),
      () => order.push('stopProcessing'),
      testDiagnostics()
    );
    lifecycle.install();

    signals.trigger('SIGTERM');
    await lifecycle.shutdown();

    expect(flush).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['stopAccepting', 'flush', 'stopProcessing']);
  });

  it('drains once across repeated signals and explicit shutdown, then removes handlers', async () => {
    const signals = new FakeProcessSignals();
    const flush = jest.fn(async () => undefined);
    const stopAccepting = jest.fn();
    const stopProcessing = jest.fn();
    const lifecycle = new Lifecycle(
      SIGNALS,
      signals,
      flush,
      5000,
      stopAccepting,
      stopProcessing,
      testDiagnostics()
    );
    lifecycle.install();

    signals.trigger('SIGTERM');
    signals.trigger('SIGINT');
    await lifecycle.shutdown();
    await lifecycle.shutdown();

    expect(flush).toHaveBeenCalledTimes(1);
    expect(stopAccepting).toHaveBeenCalledTimes(1);
    expect(stopProcessing).toHaveBeenCalledTimes(1);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
    expect(signals.listenerCount('SIGINT')).toBe(0);
  });

  it('resolves within the bounded timeout even if the drain never settles', async () => {
    jest.useFakeTimers();
    const signals = new FakeProcessSignals();
    const stopProcessing = jest.fn();
    const lifecycle = new Lifecycle(
      SIGNALS,
      signals,
      () => new Promise<void>(() => undefined),
      50,
      () => undefined,
      stopProcessing,
      testDiagnostics()
    );

    const done = lifecycle.shutdown();
    await jest.advanceTimersByTimeAsync(50);
    await done;

    expect(stopProcessing).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });
});
