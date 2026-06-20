import { StdoutSource } from '../../src/capture/sources/stdout-source';
import { Sink } from '../../src/capture/sink';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';

describe('StdoutSource', () => {
  let originalWrite: typeof process.stdout.write;

  beforeEach(() => {
    originalWrite = process.stdout.write;
  });

  afterEach(() => {
    process.stdout.write = originalWrite;
  });

  it('captures plain text as a stdout LogRecord with trimmed message', () => {
    const sink = new FakeSink();
    const source = new StdoutSource(sink, new FakeClock(1234), 'checkout', 'prod', new TestDiagnostics());
    source.install();
    process.stdout.write('hello\n');
    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({ kind: 'log', source: 'stdout', level: 'info', timestamp: 1234, message: 'hello' });
    expect(Object.isFrozen(sink.events[0])).toBe(true);
  });

  it('skips Pino-shaped JSON (msg present) to avoid double-capture', () => {
    const sink = new FakeSink();
    const source = new StdoutSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
    source.install();
    process.stdout.write(JSON.stringify({ msg: 'x', time: 1 }) + '\n');
    expect(sink.events).toHaveLength(0);
  });

  it('skips Winston-shaped JSON (message + level present)', () => {
    const sink = new FakeSink();
    const source = new StdoutSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
    source.install();
    process.stdout.write(JSON.stringify({ message: 'x', level: 'info' }) + '\n');
    expect(sink.events).toHaveLength(0);
  });

  it('captures malformed JSON as raw text', () => {
    const sink = new FakeSink();
    const source = new StdoutSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
    source.install();
    process.stdout.write('{bad\n');
    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({ source: 'stdout', message: '{bad' });
  });

  it('restores process.stdout.write after dispose()', () => {
    const before = process.stdout.write;
    const source = new StdoutSource(new FakeSink(), new FakeClock(0), 'c', 't', new TestDiagnostics());
    source.install();
    expect(process.stdout.write).not.toBe(before);
    source.dispose();
    expect(process.stdout.write).toBe(before);
  });

  it('always writes the original text even when the sink throws, and never throws into the caller', () => {
    const written = jest.fn(() => true);
    process.stdout.write = written as typeof process.stdout.write;
    const diagnostics = new TestDiagnostics();
    const throwingSink: Sink = { emit: () => { throw new Error('boom'); } };
    const source = new StdoutSource(throwingSink, new FakeClock(0), 'c', 't', diagnostics);
    source.install();
    expect(() => process.stdout.write('payload\n')).not.toThrow();
    expect(written).toHaveBeenCalledWith('payload\n', undefined, undefined);
    expect(diagnostics.errorCount).toBe(1);
  });
});
