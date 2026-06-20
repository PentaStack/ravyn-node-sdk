import { ConsoleSource } from '../../src/capture/sources/console-source';
import { Sink } from '../../src/capture/sink';
import { sdkMeta } from '../../src/constants/sdk-meta';
import { resolveConfig } from '../../src/config/resolve-config';
import { ConfigError } from '../../src/config/config-error';
import { CircuitBreaker } from '../../src/delivery/circuit-breaker';
import { Compressor } from '../../src/delivery/compressor';
import { Dispatcher } from '../../src/delivery/dispatcher';
import { EventQueue } from '../../src/delivery/event-queue';
import { Exporter, ExportResult } from '../../src/delivery/exporter';
import { ExportPayload } from '../../src/delivery/export-payload';
import { RetryPolicy } from '../../src/delivery/retry-policy';
import { Diagnostics } from '../../src/foundation/diagnostics';
import { Pipeline } from '../../src/processing/pipeline';
import { Processor } from '../../src/processing/processor';
import { createSdk, Sdk } from '../../src/sdk';
import { init } from '../../src/index';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { LogRecord } from '../../src/model/log-record';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { testDiagnostics } from '../support/fake-diagnostics';

const DSN = 'http://supersecretpublickey@localhost:9000/1';

class ThrowingProcessor implements Processor {
  process(): TelemetryEvent | null {
    throw new Error('processor exploded');
  }
}

class ThrowingSink implements Sink {
  emit(): void {
    throw new Error('emit exploded');
  }
}

class ThrowingExporter implements Exporter {
  constructor(private readonly message: string) {}
  export(_payload: ExportPayload): Promise<ExportResult> {
    throw new Error(this.message);
  }
}

function logRecord(): LogRecord {
  return {
    kind: 'log',
    source: 'console',
    level: 'info',
    timestamp: 0,
    message: 'hello',
    context: { service: 'checkout', environment: 'test' },
  };
}

describe('fault isolation', () => {
  let originalConsoleLog: typeof console.log;

  beforeEach(() => {
    originalConsoleLog = console.log;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    jest.restoreAllMocks();
  });

  it('swallows a pipeline fault inside emit', () => {
    const clock = new FakeClock(0);
    const retryPolicy = new RetryPolicy(new FixedRandomness(0), 0, 0, 0);
    const breaker = new CircuitBreaker(clock, 100, 60_000);
    const dispatcher = new Dispatcher(
      new EventQueue(10),
      new Compressor(),
      new ThrowingExporter('unused'),
      clock,
      sdkMeta,
      100,
      retryPolicy,
      breaker,
      testDiagnostics()
    );
    const sdk = new Sdk(new Pipeline([new ThrowingProcessor()]), dispatcher, testDiagnostics(), clock, { service: 'checkout', environment: 'test' });

    expect(() => sdk.emit(logRecord())).not.toThrow();
  });

  it('keeps the host console.log alive and its output intact when emit throws', () => {
    const originalSpy = jest.fn();
    console.log = originalSpy;
    const source = new ConsoleSource(
      new ThrowingSink(),
      new FakeClock(0),
      'checkout',
      'test',
      testDiagnostics()
    );
    source.install();

    expect(() => console.log('hello')).not.toThrow();
    expect(originalSpy).toHaveBeenCalledWith('hello');

    source.dispose();
  });

  it('does not crash the host when the exporter throws on export', async () => {
    const config = resolveConfig({
      dsn: DSN,
      service: 'checkout',
      environment: 'test',
    });
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    const stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation();
    const sdk = createSdk(config, {
      clock: new FakeClock(0),
      exporter: new ThrowingExporter('export failed for supersecretpublickey'),
      signals: new FakeProcessSignals(),
    });

    expect(() => console.log('hi')).not.toThrow();
    await expect(sdk.deliver()).resolves.toBeUndefined();

    const leaked = [...errorSpy.mock.calls, ...stderrSpy.mock.calls]
      .flat()
      .some((part) => String(part).includes('supersecretpublickey'));
    expect(leaked).toBe(false);
  });

  it('still fails closed and throws on invalid config', () => {
    expect(() => init({ dsn: 'not a url' })).toThrow(ConfigError);
  });

  it('returns a usable sdk for valid config', () => {
    const sdk = init({ dsn: DSN, service: 'checkout', environment: 'test' });
    expect(sdk).toBeInstanceOf(Sdk);
  });
});

describe('systematic fault isolation: a thrown collaborator never reaches the host', () => {
  const clock = new FakeClock(0);

  function okExporter(): Exporter {
    return { export: async (): Promise<ExportResult> => ({ ok: true }) };
  }

  function build(exporter: Exporter): {
    dispatcher: Dispatcher;
    queue: EventQueue;
    compressor: Compressor;
    breaker: CircuitBreaker;
    diagnostics: Diagnostics;
  } {
    const queue = new EventQueue(10);
    const compressor = new Compressor();
    const breaker = new CircuitBreaker(clock, 100, 60_000);
    const retryPolicy = new RetryPolicy(new FixedRandomness(0), 0, 0, 0);
    const diagnostics = new Diagnostics(false, () => undefined, []);
    const dispatcher = new Dispatcher(
      queue,
      compressor,
      exporter,
      clock,
      sdkMeta,
      100,
      retryPolicy,
      breaker,
      diagnostics
    );
    queue.enqueue(logRecord());
    return { dispatcher, queue, compressor, breaker, diagnostics };
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('survives a throwing queue and counts the fault', async () => {
    const { dispatcher, queue, diagnostics } = build(okExporter());
    jest.spyOn(queue, 'dequeueBatch').mockImplementation(() => {
      throw new Error('queue exploded');
    });

    await expect(dispatcher.flushBatch()).resolves.toBeUndefined();
    expect(diagnostics.errorCount).toBeGreaterThan(0);
  });

  it('survives a throwing compressor and counts the fault', async () => {
    const { dispatcher, compressor, diagnostics } = build(okExporter());
    jest.spyOn(compressor, 'compress').mockImplementation(() => {
      throw new Error('compressor exploded');
    });

    await expect(dispatcher.flushBatch()).resolves.toBeUndefined();
    expect(diagnostics.errorCount).toBeGreaterThan(0);
  });

  it('survives a throwing exporter and counts the fault', async () => {
    const { dispatcher, diagnostics } = build(new ThrowingExporter('exporter exploded'));

    await expect(dispatcher.flushBatch()).resolves.toBeUndefined();
    expect(diagnostics.errorCount).toBeGreaterThan(0);
  });

  it('survives a throwing breaker and counts the fault', async () => {
    const { dispatcher, breaker, diagnostics } = build(okExporter());
    jest.spyOn(breaker, 'isOpen').mockImplementation(() => {
      throw new Error('breaker exploded');
    });

    await expect(dispatcher.flushBatch()).resolves.toBeUndefined();
    expect(diagnostics.errorCount).toBeGreaterThan(0);
  });
});
