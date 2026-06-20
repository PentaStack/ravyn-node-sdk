import { FakeSink } from './fake-sink';
import { LogRecord } from '../../src/model/log-record';

function logRecord(message: string): LogRecord {
  return {
    kind: 'log',
    source: 'console',
    level: 'info',
    timestamp: 0,
    message,
    context: { service: 'checkout', environment: 'test' },
  };
}

describe('FakeSink', () => {
  it('records every emitted event in order', () => {
    const sink = new FakeSink();

    sink.emit(logRecord('first'));
    sink.emit(logRecord('second'));

    expect(sink.events).toHaveLength(2);
    expect(sink.events[0]).toMatchObject({ message: 'first' });
    expect(sink.events[1]).toMatchObject({ message: 'second' });
  });

  it('clears recorded events on reset', () => {
    const sink = new FakeSink();
    sink.emit(logRecord('before reset'));

    sink.reset();

    expect(sink.events).toHaveLength(0);
  });
});
