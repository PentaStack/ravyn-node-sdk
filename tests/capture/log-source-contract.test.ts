import { LogSource } from '../../src/capture/log-source';
import { ConsoleSource } from '../../src/capture/sources/console-source';
import { PinoSource } from '../../src/capture/sources/pino-source';
import { StdoutSource } from '../../src/capture/sources/stdout-source';
import { createWinstonSource } from '../../src/capture/sources/winston-source';
import { LogRecord } from '../../src/model/log-record';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';
import { snapshotConsole } from '../support/console-snapshot';

interface LogSourceUnderTest {
  source: LogSource;
  sink: FakeSink;
  diagnostics: TestDiagnostics;
  trigger: () => void;
}

type LogSourceFactory = () => LogSourceUnderTest;

export function describeLogSourceContract(name: string, factory: LogSourceFactory): void {
  describe(`${name} — LogSource contract`, () => {
    it('captures a triggered log after install()', () => {
      const { source, sink, trigger } = factory();
      source.install();
      trigger();
      expect(sink.events).toHaveLength(1);
      expect(sink.events[0]).toMatchObject({ kind: 'log', source: source.name });
      expect((sink.events[0] as LogRecord).level).toBeDefined();
    });

    it('warns once and does not double-register on a second install()', () => {
      const { source, sink, diagnostics, trigger } = factory();
      source.install();
      source.install();
      trigger();
      expect(sink.events).toHaveLength(1);
      expect(diagnostics.warnings).toHaveLength(1);
      expect(diagnostics.warnings[0]).toContain('already installed');
    });

    it('stops capturing after dispose()', () => {
      const { source, sink, trigger } = factory();
      source.install();
      source.dispose();
      trigger();
      expect(sink.events).toHaveLength(0);
    });

    it('re-enables capture after dispose() then install()', () => {
      const { source, sink, trigger } = factory();
      source.install();
      source.dispose();
      source.install();
      trigger();
      expect(sink.events).toHaveLength(1);
    });
  });
}

function makeConsoleSourceUnderTest(): LogSourceUnderTest {
  const sink = new FakeSink();
  const diagnostics = new TestDiagnostics();
  const source = new ConsoleSource(
    sink,
    new FakeClock(1000),
    'checkout',
    'test',
    diagnostics
  );
  return { source, sink, diagnostics, trigger: () => console.log('x') };
}

function makePinoSourceUnderTest(): LogSourceUnderTest {
  const sink = new FakeSink();
  const diagnostics = new TestDiagnostics();
  const source = new PinoSource(sink, new FakeClock(1000), 'checkout', 'test', diagnostics);
  const line = JSON.stringify({ level: 30, time: 1, pid: 1, hostname: 'h', msg: 'x', userId: 'u1' });
  return { source, sink, diagnostics, trigger: () => source.write(line) };
}

function makeWinstonSourceUnderTest(): LogSourceUnderTest {
  const sink = new FakeSink();
  const diagnostics = new TestDiagnostics();
  const source = createWinstonSource(sink, new FakeClock(1000), 'checkout', 'test', diagnostics);
  if (source === undefined) {
    throw new Error('winston-transport unavailable in the test environment');
  }
  return {
    source,
    sink,
    diagnostics,
    trigger: () =>
      source.log({ message: 'x', level: 'info', [Symbol.for('level')]: 'info' }, () => undefined),
  };
}

describeLogSourceContract('PinoSource', makePinoSourceUnderTest);
describeLogSourceContract('WinstonSource', makeWinstonSourceUnderTest);

describe('ConsoleSource', () => {
  let restoreConsole: () => void;

  beforeEach(() => {
    restoreConsole = snapshotConsole();
  });

  afterEach(() => {
    restoreConsole();
  });

  describeLogSourceContract('ConsoleSource', makeConsoleSourceUnderTest);
});

function makeStdoutSourceUnderTest(): LogSourceUnderTest {
  const sink = new FakeSink();
  const diagnostics = new TestDiagnostics();
  const source = new StdoutSource(sink, new FakeClock(1000), 'checkout', 'test', diagnostics);
  return { source, sink, diagnostics, trigger: () => { process.stdout.write('test\n'); } };
}

describe('StdoutSource', () => {
  let originalWrite: typeof process.stdout.write;

  beforeEach(() => {
    originalWrite = process.stdout.write;
  });

  afterEach(() => {
    process.stdout.write = originalWrite;
  });

  describeLogSourceContract('StdoutSource', makeStdoutSourceUnderTest);
});
