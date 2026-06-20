import { Sink } from '../../src/capture/sink';
import { PinoSource } from '../../src/capture/sources/pino-source';
import { LogRecord } from '../../src/model/log-record';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';

it('maps msg to message and non-standard fields to attributes', () => {
  const sink = new FakeSink();
  const source = new PinoSource(sink, new FakeClock(1234), 'checkout', 'prod', new TestDiagnostics());
  source.install();
  source.write(JSON.stringify({ level: 30, time: 99, pid: 7, hostname: 'h', msg: 'hello', userId: 'u1', retries: 2 }));
  expect(sink.events).toHaveLength(1);
  expect(sink.events[0]).toMatchObject({
    kind: 'log', source: 'pino', level: 'info', timestamp: 1234, message: 'hello',
    attributes: { userId: 'u1', retries: 2 },
  });
  const attributes = (sink.events[0] as LogRecord).attributes ?? {};
  expect(attributes).not.toHaveProperty('msg');
  expect(attributes).not.toHaveProperty('time');
  expect(attributes).not.toHaveProperty('pid');
  expect(attributes).not.toHaveProperty('hostname');
  expect(attributes).not.toHaveProperty('level');
  expect(Object.isFrozen(sink.events[0])).toBe(true);
});

it('maps pino numeric levels to severity', () => {
  const sink = new FakeSink();
  const source = new PinoSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
  source.install();
  source.write(JSON.stringify({ level: 10, msg: 'a' }));
  source.write(JSON.stringify({ level: 20, msg: 'b' }));
  source.write(JSON.stringify({ level: 40, msg: 'c' }));
  source.write(JSON.stringify({ level: 50, msg: 'd' }));
  source.write(JSON.stringify({ level: 60, msg: 'e' }));
  expect(sink.events.map((event) => (event as LogRecord).level)).toEqual([
    'trace',
    'debug',
    'warn',
    'error',
    'fatal',
  ]);
});

it('ignores invalid JSON without emitting or throwing', () => {
  const sink = new FakeSink();
  const source = new PinoSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
  source.install();
  expect(() => source.write('not json{')).not.toThrow();
  expect(sink.events).toHaveLength(0);
});

it('does not throw into the caller when the sink throws', () => {
  const diagnostics = new TestDiagnostics();
  const throwingSink: Sink = { emit: () => { throw new Error('boom'); } };
  const source = new PinoSource(throwingSink, new FakeClock(0), 'c', 't', diagnostics);
  source.install();
  expect(() => source.write(JSON.stringify({ msg: 'x' }))).not.toThrow();
  expect(diagnostics.errorCount).toBe(1);
});
