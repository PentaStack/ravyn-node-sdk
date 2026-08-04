import { ConfigError } from '../../src/config/config-error';
import { Dsn } from '../../src/config/dsn';

describe('Dsn', () => {
  it('keeps the ingest path as the endpoint and parses the public key', () => {
    const dsn = new Dsn('https://key@ingest.ravyn.io/ingest/telemetry');
    expect(dsn.endpoint).toBe('https://ingest.ravyn.io/ingest/telemetry');
    expect(dsn.publicKey).toBe('key');
  });

  it('allows http for loopback hosts', () => {
    expect(new Dsn('http://key@localhost:9000/ingest/telemetry').endpoint).toBe(
      'http://localhost:9000/ingest/telemetry'
    );
    expect(new Dsn('http://key@127.0.0.1:9000/ingest/telemetry').endpoint).toBe(
      'http://127.0.0.1:9000/ingest/telemetry'
    );
  });

  it('allows http for the ::1 loopback host', () => {
    expect(new Dsn('http://key@[::1]:9000/ingest/telemetry').endpoint).toBe(
      'http://[::1]:9000/ingest/telemetry'
    );
  });

  it('rejects http for non-loopback hosts', () => {
    expect(() => new Dsn('http://key@ingest.ravyn.io/1')).toThrow(
      ConfigError
    );
  });

  it('rejects a DSN without a public key', () => {
    expect(() => new Dsn('https://ingest.ravyn.io/1')).toThrow(ConfigError);
  });
});
