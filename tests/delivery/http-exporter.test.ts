import { Dsn } from '../../src/config/dsn';
import { HttpExporter } from '../../src/delivery/http-exporter';
import { Envelope } from '../../src/model/envelope';
import { LogRecord } from '../../src/model/log-record';

const record: LogRecord = {
  kind: 'log',
  timestamp: 1000,
  message: 'hello',
  context: { service: 'checkout', environment: 'test' },
};

const envelope: Envelope = {
  sentAt: 1000,
  sdk: { name: '@pentastack/sdk', version: '0.0.0' },
  events: [record],
};

describe('HttpExporter', () => {
  const dsn = new Dsn('http://key@localhost:9000/1');
  let fetchSpy: jest.SpyInstance;

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('POSTs the envelope JSON to the Dsn endpoint and reports success', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));

    const result = await new HttpExporter(dsn).export(envelope);

    expect(result).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://localhost:9000');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual(envelope);
  });

  it('reports failure on a non-2xx response', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 500 }));

    await expect(new HttpExporter(dsn).export(envelope)).resolves.toEqual({
      ok: false,
    });
  });

  it('swallows a transport failure and reports failure', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(new HttpExporter(dsn).export(envelope)).resolves.toEqual({
      ok: false,
    });
  });

  it('never logs on failure (no secret leakage)', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('boom'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});

    await new HttpExporter(dsn).export(envelope);

    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});
