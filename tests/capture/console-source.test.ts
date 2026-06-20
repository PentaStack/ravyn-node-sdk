import { format } from 'node:util';
import { ConsoleSource } from '../../src/capture/sources/console-source';
import { LogRecord } from '../../src/model/log-record';
import { WriteGuard } from '../../src/capture/write-guard';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';
import { snapshotConsole } from '../support/console-snapshot';

describe('ConsoleSource', () => {
  let restore: () => void;

  beforeEach(() => {
    restore = snapshotConsole();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    restore();
  });

  it('captures every console method tagged with its level', () => {
    jest.spyOn(console, 'debug').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'info').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'trace').mockImplementation(() => undefined);
    const sink = new FakeSink();
    const source = new ConsoleSource(
      sink,
      new FakeClock(7),
      'svc',
      'dev',
      new TestDiagnostics()
    );
    source.install();

    console.debug('d');
    console.log('l');
    console.info('i');
    console.warn('w');
    console.error('e');
    console.trace('t');

    expect(sink.events.map((event) => (event as LogRecord).level)).toEqual([
      'debug',
      'info',
      'info',
      'warn',
      'error',
      'trace',
    ]);
    expect(
      sink.events.every((event) => (event as LogRecord).source === 'console')
    ).toBe(true);
    expect(Object.isFrozen(sink.events[0])).toBe(true);
  });

  it('renders the message with util.format so objects are not [object Object]', () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const sink = new FakeSink();
    const source = new ConsoleSource(
      sink,
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();

    console.log('user', { id: 'u1' });

    expect((sink.events[0] as LogRecord).message).toBe(
      format('user', { id: 'u1' })
    );
    expect((sink.events[0] as LogRecord).message).toContain("{ id: 'u1' }");
  });

  it('forwards to the original method and raises the write guard around it', () => {
    const writeGuard: WriteGuard = { active: false };
    let activeDuringForward = false;
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {
      activeDuringForward = writeGuard.active;
    });
    const source = new ConsoleSource(
      new FakeSink(),
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics(),
      writeGuard
    );
    source.install();

    console.log('payload', 1);

    expect(logSpy).toHaveBeenCalledWith('payload', 1);
    expect(activeDuringForward).toBe(true);
    expect(writeGuard.active).toBe(false);
  });

  it('restores every patched method on dispose', () => {
    const before = {
      debug: console.debug,
      log: console.log,
      info: console.info,
      warn: console.warn,
      error: console.error,
      trace: console.trace,
    };
    const source = new ConsoleSource(
      new FakeSink(),
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    expect(console.log).not.toBe(before.log);
    source.dispose();

    expect(console.debug).toBe(before.debug);
    expect(console.log).toBe(before.log);
    expect(console.info).toBe(before.info);
    expect(console.warn).toBe(before.warn);
    expect(console.error).toBe(before.error);
    expect(console.trace).toBe(before.trace);
  });
});
