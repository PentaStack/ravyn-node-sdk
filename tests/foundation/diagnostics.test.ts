import { Diagnostics } from '../../src/foundation/diagnostics';

describe('Diagnostics', () => {
  it('increments the error counter on every recorded fault', () => {
    const diagnostics = new Diagnostics(false, () => undefined, []);

    diagnostics.record(new Error('one'));
    diagnostics.record(new Error('two'));

    expect(diagnostics.errorCount).toBe(2);
  });

  it('stays silent when debug is disabled', () => {
    const write = jest.fn();
    const diagnostics = new Diagnostics(false, write, []);

    diagnostics.record(new Error('quiet'));

    expect(write).not.toHaveBeenCalled();
  });

  it('writes the fault when debug is enabled', () => {
    const write = jest.fn();
    const diagnostics = new Diagnostics(true, write, []);

    diagnostics.record(new Error('exporter exploded'));

    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0]).toContain('exporter exploded');
  });

  it('never leaks the dsn or public key', () => {
    const write = jest.fn();
    const publicKey = 'supersecretpublickey';
    const endpoint = 'https://ingest.pentastack.io';
    const diagnostics = new Diagnostics(true, write, [publicKey, endpoint]);

    diagnostics.record(new Error(`export failed for ${publicKey} at ${endpoint}/1`));

    const line: string = write.mock.calls[0][0];
    expect(line).not.toContain(publicKey);
    expect(line).not.toContain(endpoint);
    expect(line).toContain('[REDACTED]');
  });

  it('never leaks the dsn or public key through warn', () => {
    const write = jest.fn();
    const publicKey = 'supersecretpublickey';
    const endpoint = 'https://ingest.pentastack.io';
    const diagnostics = new Diagnostics(true, write, [publicKey, endpoint]);

    diagnostics.warn(`retry to ${endpoint}/1 with ${publicKey}`);

    const line: string = write.mock.calls[0][0];
    expect(line).not.toContain(publicKey);
    expect(line).not.toContain(endpoint);
    expect(line).toContain('[REDACTED]');
  });
});
