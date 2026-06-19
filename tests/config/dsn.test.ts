import { ConfigError } from '../../src/config/config-error';
import { Dsn } from '../../src/config/dsn';

describe('Dsn', () => {
  it('parses an https endpoint and public key', () => {
    const dsn = new Dsn('https://key@ingest.pentastack.io/1');
    expect(dsn.endpoint).toBe('https://ingest.pentastack.io');
    expect(dsn.publicKey).toBe('key');
  });

  it('allows http for loopback hosts', () => {
    expect(new Dsn('http://key@localhost:9000/1').endpoint).toBe(
      'http://localhost:9000'
    );
    expect(new Dsn('http://key@127.0.0.1:9000/1').endpoint).toBe(
      'http://127.0.0.1:9000'
    );
  });

  it('allows http for the ::1 loopback host', () => {
    expect(new Dsn('http://key@[::1]:9000/1').endpoint).toBe('http://[::1]:9000');
  });

  it('rejects http for non-loopback hosts', () => {
    expect(() => new Dsn('http://key@ingest.pentastack.io/1')).toThrow(
      ConfigError
    );
  });

  it('rejects a DSN without a public key', () => {
    expect(() => new Dsn('https://ingest.pentastack.io/1')).toThrow(ConfigError);
  });
});
