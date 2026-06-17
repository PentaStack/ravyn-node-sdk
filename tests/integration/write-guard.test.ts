import { ConsoleSource } from '../../src/capture/sources/console-source';
import { StdoutSource } from '../../src/capture/sources/stdout-source';
import { WriteGuard } from '../../src/capture/write-guard';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';

describe('WriteGuard — console.log double-capture prevention', () => {
  let originalConsoleLog: typeof console.log;
  let originalStdoutWrite: typeof process.stdout.write;

  beforeEach(() => {
    originalConsoleLog = console.log;
    originalStdoutWrite = process.stdout.write;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    process.stdout.write = originalStdoutWrite;
  });

  it('console.log with both sources and a shared WriteGuard produces exactly one event', () => {
    const sink = new FakeSink();
    const clock = new FakeClock(1000);
    const diagnostics = new TestDiagnostics();
    const writeGuard: WriteGuard = { active: false };
    const consoleSource = new ConsoleSource(sink, clock, 'svc', 'test', diagnostics, writeGuard);
    const stdoutSource = new StdoutSource(sink, clock, 'svc', 'test', diagnostics, writeGuard);

    consoleSource.install();
    stdoutSource.install();

    console.log('guard test');

    consoleSource.dispose();
    stdoutSource.dispose();

    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({ kind: 'log', source: 'console' });
  });


});
