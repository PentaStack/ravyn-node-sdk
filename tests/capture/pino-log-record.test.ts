import {
  isPinoLine,
  toPinoLogRecord,
} from '../../src/capture/sources/pino-log-record';
import { FakeClock } from '../support/fake-clock';

it('maps msg/level and folds remaining fields into attributes, stripping pino meta', () => {
  const record = toPinoLogRecord(
    { level: 50, time: 9, pid: 1, hostname: 'h', msg: 'down', svc: 'api' },
    new FakeClock(42),
    { service: 'c', environment: 't' }
  );
  expect(record).toMatchObject({
    kind: 'log',
    source: 'pino',
    level: 'error',
    timestamp: 42,
    message: 'down',
    attributes: { svc: 'api' },
    context: { service: 'c', environment: 't' },
  });
  expect(record.attributes).not.toHaveProperty('time');
  expect(record.attributes).not.toHaveProperty('pid');
  expect(record.attributes).not.toHaveProperty('hostname');
  expect(Object.isFrozen(record)).toBe(true);
});

it('defaults a missing level to info and a missing msg to an empty message', () => {
  const record = toPinoLogRecord({}, new FakeClock(0), {
    service: 'c',
    environment: 't',
  });
  expect(record.level).toBe('info');
  expect(record.message).toBe('');
  expect(record.attributes).toBeUndefined();
});

it('isPinoLine is true only for a numeric level with a msg field', () => {
  expect(isPinoLine({ level: 30, msg: 'x' })).toBe(true);
  expect(isPinoLine({ level: 'info', message: 'x' })).toBe(false);
  expect(isPinoLine({ level: 30 })).toBe(false);
  expect(isPinoLine({ msg: 'x' })).toBe(false);
});
