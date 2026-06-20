import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Compressor } from '../../src/delivery/compressor';
import { Envelope } from '../../src/model/envelope';
import { ExportPayload } from '../../src/delivery/export-payload';
import { sdkMeta } from '../../src/constants/sdk-meta';
import { LogRecord } from '../../src/model/log-record';
import { CircuitBreaker } from '../../src/delivery/circuit-breaker';
import { Dispatcher } from '../../src/delivery/dispatcher';
import { EventQueue } from '../../src/delivery/event-queue';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { RetryPolicy } from '../../src/delivery/retry-policy';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { testDiagnostics } from '../support/fake-diagnostics';

const gunzipAsync = promisify(gunzip);

const record: LogRecord = {
  kind: 'log',
  source: 'console',
  level: 'info',
  timestamp: 1000,
  message: 'hello',
  context: { service: 'checkout', environment: 'test' },
};

const envelope: Envelope = {
  sentAt: 1000,
  sdk: sdkMeta,
  events: [record],
};

describe('Compressor', () => {
  it('produces a Buffer body with contentEncoding gzip', async () => {
    const compressor = new Compressor();
    const payload = await compressor.compress(envelope);

    expect(Buffer.isBuffer(payload.body)).toBe(true);
    expect(payload.contentEncoding).toBe('gzip');
  });

  it('round-trip: gunzip of the compressed body parses back to the original envelope', async () => {
    const compressor = new Compressor();
    const payload = await compressor.compress(envelope);

    const decompressed = await gunzipAsync(payload.body);
    const decoded = JSON.parse(decompressed.toString());

    expect(decoded).toEqual(envelope);
  });

  it('a compressor that throws is absorbed by guardAsync in flushBatch', async () => {
    class ThrowingCompressor extends Compressor {
      override compress(): Promise<ExportPayload> {
        throw new Error('compress exploded');
      }
    }

    const exporter = new InMemoryExporter();
    const queue = new EventQueue(100);
    const clock = new FakeClock(1000);
    const retryPolicy = new RetryPolicy(new FixedRandomness(0), 0, 0, 0);
    const breaker = new CircuitBreaker(clock, 100, 60_000);
    const dispatcher = new Dispatcher(
      queue,
      new ThrowingCompressor(),
      exporter,
      clock,
      sdkMeta,
      100,
      retryPolicy,
      breaker,
      testDiagnostics()
    );

    dispatcher.enqueue({
      kind: 'log',
      timestamp: 1,
      context: { service: 'checkout', environment: 'test' },
    });

    await expect(dispatcher.flushBatch()).resolves.toBeUndefined();
    expect(exporter.payloads).toHaveLength(0);
  });
});
