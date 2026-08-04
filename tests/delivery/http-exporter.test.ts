import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Dsn } from '../../src/config/dsn';
import { HttpExporter } from '../../src/delivery/http-exporter';
import { ExportPayload } from '../../src/delivery/export-payload';

const gzipAsync = promisify(gzip);

async function makePayload(data: unknown): Promise<ExportPayload> {
  const body = await gzipAsync(JSON.stringify(data));
  return { body, contentEncoding: 'gzip' };
}

describe('HttpExporter', () => {
  const dsn = new Dsn('http://key@localhost:9000/ingest/telemetry');
  let fetchSpy: jest.SpyInstance;

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('POSTs a gzip body with Content-Type and Content-Encoding headers', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));

    const payload = await makePayload({ sentAt: 1000, sdk: { name: 'ravyn', version: '0.0.0' }, events: [] });
    const result = await new HttpExporter(dsn).export(payload);

    expect(result).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://localhost:9000/ingest/telemetry');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
    });
    expect(init.body).toBe(payload.body);
  });

  it('reports failure on a non-2xx response', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 500 }));

    const payload = await makePayload({ sentAt: 1000, sdk: { name: 'ravyn', version: '0.0.0' }, events: [] });
    await expect(new HttpExporter(dsn).export(payload)).resolves.toEqual({
      ok: false,
    });
  });

  it('swallows a transport failure and reports failure', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));

    const payload = await makePayload({});
    await expect(new HttpExporter(dsn).export(payload)).resolves.toEqual({
      ok: false,
    });
  });

  it('never logs on failure (no secret leakage)', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('boom'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});

    const payload = await makePayload({});
    await new HttpExporter(dsn).export(payload);

    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});
