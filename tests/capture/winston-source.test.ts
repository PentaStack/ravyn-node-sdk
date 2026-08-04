import { Sink } from '../../src/capture/sink';
import {
  createWinstonSource,
  WinstonSource,
} from '../../src/capture/sources/winston-source';
import { LogRecord } from '../../src/model/log-record';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';

function createWinstonSourceOrThrow(
  ...args: Parameters<typeof createWinstonSource>
): WinstonSource {
  const source = createWinstonSource(...args);
  if (source === undefined) {
    throw new Error('winston-transport unavailable in the test environment');
  }
  return source;
}

it('maps message and strips level/splat/symbols, always calling callback', () => {
  const sink = new FakeSink();
  const source = createWinstonSourceOrThrow(sink, new FakeClock(555), 'checkout', 'prod', new TestDiagnostics());
  source.install();
  let called = false;
  source.log(
    { message: 'order placed', level: 'info', splat: [1, 2], orderId: 'o-9', [Symbol.for('level')]: 'info' },
    () => { called = true; }
  );
  expect(called).toBe(true);
  expect(sink.events).toHaveLength(1);
  expect(sink.events[0]).toMatchObject({ kind: 'log', source: 'winston', level: 'info', timestamp: 555, message: 'order placed' });
  const attributes = (sink.events[0] as LogRecord).attributes ?? {};
  expect(attributes).toEqual({ orderId: 'o-9' });
  expect(attributes).not.toHaveProperty('level');
  expect(attributes).not.toHaveProperty('splat');
  expect(Object.getOwnPropertySymbols(attributes)).toHaveLength(0);
});

it('calls the callback even when the sink throws', () => {
  const diagnostics = new TestDiagnostics();
  const throwingSink: Sink = { emit: () => { throw new Error('boom'); } };
  const source = createWinstonSourceOrThrow(throwingSink, new FakeClock(0), 'c', 't', diagnostics);
  source.install();
  let called = false;
  source.log({ message: 'x', level: 'info' }, () => { called = true; });
  expect(called).toBe(true);
  expect(diagnostics.errorCount).toBe(1);
});

it('maps winston level names to severity', () => {
  const sink = new FakeSink();
  const source = createWinstonSourceOrThrow(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
  source.install();
  source.log({ message: 'a', level: 'warn' }, () => undefined);
  source.log({ message: 'b', level: 'silly' }, () => undefined);
  source.log({ message: 'c', level: 'http' }, () => undefined);
  source.log({ message: 'd', level: 'custom' }, () => undefined);
  expect((sink.events[0] as LogRecord).level).toBe('warn');
  expect((sink.events[1] as LogRecord).level).toBe('trace');
  expect((sink.events[2] as LogRecord).level).toBe('debug');
  expect((sink.events[3] as LogRecord).level).toBe('info');
});
