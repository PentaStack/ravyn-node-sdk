import { ConfigError } from './config-error';

export class Dsn {
  readonly endpoint: string;
  readonly publicKey: string;

  constructor(raw: string) {
    const url = Dsn.parse(raw);
    if (url.protocol !== 'https:' && !Dsn.isLoopback(url)) {
      throw new ConfigError('DSN must use https');
    }
    if (url.username === '') {
      throw new ConfigError('DSN must include a public key');
    }
    // The DSN path is the ingest route (e.g. /ingest/telemetry) — keep it; the SDK
    // POSTs directly to `endpoint`. Dropping it would send telemetry to the host root.
    this.endpoint = url.origin + url.pathname;
    this.publicKey = url.username;
    Object.freeze(this);
  }

  private static isLoopback(url: URL): boolean {
    return (
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' ||
        url.hostname === '127.0.0.1' ||
        url.hostname === '[::1]')
    );
  }

  private static parse(raw: string): URL {
    try {
      return new URL(raw);
    } catch {
      throw new ConfigError('DSN is not a valid URL');
    }
  }
}
