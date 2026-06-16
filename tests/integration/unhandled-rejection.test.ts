import { GlobalErrorHooks } from '../../src/capture/errors/global-error-hooks';
import { Diagnostics } from '../../src/foundation/diagnostics';
import { ErrorEvent } from '../../src/model/error-event';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';

const context = { service: 'svc', environment: 'test' };
const clock = { now: () => 1000 };

function makeHooks(overrides: {
  onEmit?: (e: TelemetryEvent) => void;
  diagnostics?: Diagnostics;
} = {}): {
  hooks: GlobalErrorHooks;
  processErrors: FakeProcessErrors;
  processExit: FakeProcessExit;
  emitted: TelemetryEvent[];
} {
  const emitted: TelemetryEvent[] = [];
  const sink = { emit: (e: TelemetryEvent) => { overrides.onEmit?.(e); emitted.push(e); } };
  const processErrors = new FakeProcessErrors();
  const processExit = new FakeProcessExit();
  const diagnostics = overrides.diagnostics ?? new Diagnostics(false, () => undefined, []);

  const hooks = new GlobalErrorHooks(
    sink, clock, context,
    () => Promise.resolve(),
    processErrors, processExit, diagnostics
  );
  return { hooks, processErrors, processExit, emitted };
}

describe('GlobalErrorHooks — unhandledRejection', () => {
  it('emits a non-fatal ErrorEvent when unhandledRejection fires', () => {
    const { hooks, processErrors, emitted } = makeHooks();
    hooks.install();

    processErrors.triggerUnhandledRejection(new Error('rejected'));

    expect(emitted).toHaveLength(1);
    const event = emitted[0] as ErrorEvent;
    expect(event.kind).toBe('error');
    expect(event.fatal).toBe(false);
    expect(event.message).toBe('rejected');
  });

  it('does not call exit', () => {
    const { hooks, processErrors, processExit } = makeHooks();
    hooks.install();

    processErrors.triggerUnhandledRejection(new Error('rejected'));

    expect(processExit.codes).toHaveLength(0);
  });

  it('swallows a sink.emit fault and records it in diagnostics', () => {
    const diagnostics = new Diagnostics(false, () => undefined, []);
    const { hooks, processErrors } = makeHooks({
      onEmit: () => { throw new Error('sink exploded'); },
      diagnostics,
    });
    hooks.install();

    expect(() => processErrors.triggerUnhandledRejection(new Error('rejected'))).not.toThrow();

    expect(diagnostics.errorCount).toBeGreaterThan(0);
  });
});
