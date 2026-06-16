import { GlobalErrorHooks } from '../../src/capture/errors/global-error-hooks';
import { Diagnostics } from '../../src/foundation/diagnostics';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { ErrorEvent } from '../../src/model/error-event';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';

const context = { service: 'svc', environment: 'test' };
const clock = { now: () => 1000 };

function makeHooks(overrides: {
  onEmit?: (e: TelemetryEvent) => void;
  flush?: () => Promise<void>;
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
  const flush = overrides.flush ?? (() => Promise.resolve());
  const diagnostics = overrides.diagnostics ?? new Diagnostics(false, () => undefined, []);

  const hooks = new GlobalErrorHooks(sink, clock, context, flush, processErrors, processExit, diagnostics);
  return { hooks, processErrors, processExit, emitted };
}

describe('GlobalErrorHooks — uncaughtException', () => {
  it('emits a fatal ErrorEvent when uncaughtException fires', async () => {
    const { hooks, processErrors, emitted } = makeHooks();
    hooks.install();

    processErrors.triggerUncaughtException(new Error('crash'));
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(emitted).toHaveLength(1);
    const event = emitted[0] as ErrorEvent;
    expect(event.kind).toBe('error');
    expect(event.fatal).toBe(true);
    expect(event.message).toBe('crash');
  });

  it('calls emit → flush → exit(1) in strict order', async () => {
    const log: string[] = [];
    const sink = { emit: () => { log.push('emit'); } };
    const flush = async (): Promise<void> => { log.push('flush'); };
    const exit = { exit: (code: number) => { log.push(`exit:${code}`); } };
    const processErrors = new FakeProcessErrors();
    const diagnostics = new Diagnostics(false, () => undefined, []);

    const hooks = new GlobalErrorHooks(sink, clock, context, flush, processErrors, exit, diagnostics);
    hooks.install();

    processErrors.triggerUncaughtException(new Error('crash'));
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(log).toEqual(['emit', 'flush', 'exit:1']);
  });

  it('uninstall removes the handler — subsequent trigger emits nothing', async () => {
    const { hooks, processErrors, emitted } = makeHooks();
    hooks.install();
    hooks.uninstall();

    processErrors.triggerUncaughtException(new Error('crash'));
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(emitted).toHaveLength(0);
  });

  it('swallows a sink.emit fault and records it in diagnostics', async () => {
    const diagnostics = new Diagnostics(false, () => undefined, []);
    const { hooks, processErrors } = makeHooks({
      onEmit: () => { throw new Error('sink exploded'); },
      diagnostics,
    });
    hooks.install();

    expect(() => processErrors.triggerUncaughtException(new Error('crash'))).not.toThrow();
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(diagnostics.errorCount).toBeGreaterThan(0);
  });

  it('still calls exit(1) even when flush throws', async () => {
    const flush = (): Promise<void> => Promise.reject(new Error('flush failed'));
    const { hooks, processErrors, processExit } = makeHooks({ flush });
    hooks.install();

    processErrors.triggerUncaughtException(new Error('crash'));
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(processExit.codes).toEqual([1]);
  });
});
