import { FakeProcessErrors } from './fake-process-errors';

describe('FakeProcessErrors', () => {
  it('triggers registered uncaughtException handlers', () => {
    const fake = new FakeProcessErrors();
    const received: unknown[] = [];
    fake.addUncaughtException((e) => received.push(e));
    fake.triggerUncaughtException(new Error('boom'));
    expect(received).toHaveLength(1);
  });

  it('triggers registered unhandledRejection handlers', () => {
    const fake = new FakeProcessErrors();
    const received: unknown[] = [];
    fake.addUnhandledRejection((r) => received.push(r));
    fake.triggerUnhandledRejection('rejected');
    expect(received).toHaveLength(1);
  });

  it('does not trigger removed handlers', () => {
    const fake = new FakeProcessErrors();
    const received: unknown[] = [];
    const handler = (e: unknown): void => { received.push(e); };
    fake.addUncaughtException(handler);
    fake.removeUncaughtException(handler);
    fake.triggerUncaughtException(new Error('boom'));
    expect(received).toHaveLength(0);
  });
});
