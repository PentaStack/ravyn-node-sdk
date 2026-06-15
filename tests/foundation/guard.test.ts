import { guard, guardAsync } from '../../src/foundation/guard';

describe('guard', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the value when the work succeeds', () => {
    expect(guard(() => 42)).toBe(42);
  });

  it('returns undefined and does not rethrow when the work throws', () => {
    expect(
      guard(() => {
        throw new Error('boom');
      })
    ).toBeUndefined();
  });

  it('stays silent when the work throws', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    const stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation();

    guard(() => {
      throw new Error('secret-bearing failure');
    });

    expect(errorSpy).not.toHaveBeenCalled();
    expect(stderrSpy).not.toHaveBeenCalled();
  });
});

describe('guardAsync', () => {
  it('resolves to the value when the work succeeds', async () => {
    await expect(guardAsync(() => Promise.resolve('ok'))).resolves.toBe('ok');
  });

  it('resolves to undefined and never rejects when the work rejects', async () => {
    await expect(
      guardAsync(() => Promise.reject(new Error('down')))
    ).resolves.toBeUndefined();
  });
});
