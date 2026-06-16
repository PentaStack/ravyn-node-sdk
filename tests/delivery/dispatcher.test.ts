import { sdkMeta } from '../../src/constants/sdk-meta';
import { Batcher } from '../../src/delivery/batcher';
import { Compressor } from '../../src/delivery/compressor';
import { Dispatcher } from '../../src/delivery/dispatcher';
import { EventQueue } from '../../src/delivery/event-queue';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { FakeClock } from '../support/fake-clock';
import { decodePayload } from '../support/decode-payload';

function event(timestamp: number): TelemetryEvent {
  return {
    kind: 'log',
    timestamp,
    context: { service: 'checkout', environment: 'test' },
  };
}

function wire(maxBatchSize: number, flushIntervalMs: number, exporter: InMemoryExporter): Dispatcher {
  const queue = new EventQueue(100);
  const dispatcher = new Dispatcher(queue, new Compressor(), exporter, new FakeClock(1000), sdkMeta, maxBatchSize);
  const batcher = new Batcher(maxBatchSize, flushIntervalMs, () => {
    void dispatcher.flushBatch();
  });
  dispatcher.bindBatcher(batcher);
  return dispatcher;
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Dispatcher', () => {
  it('assembles one envelope from the batch with sentAt from the clock', async () => {
    const exporter = new InMemoryExporter();
    const dispatcher = wire(100, 5000, exporter);

    dispatcher.enqueue(event(1));
    dispatcher.enqueue(event(2));
    await dispatcher.flush();

    expect(exporter.payloads).toHaveLength(1);
    const payload = exporter.payloads[0];
    if (payload === undefined) { throw new Error('expected a stored payload'); }
    const decoded = await decodePayload(payload);
    expect(decoded).toEqual({ sentAt: 1000, sdk: sdkMeta, events: [event(1), event(2)] });

    await dispatcher.flush();
    expect(exporter.payloads).toHaveLength(1);
  });

  it('exports automatically once the batch size is reached without an explicit flush', async () => {
    const exporter = new InMemoryExporter();
    const dispatcher = wire(2, 5000, exporter);

    dispatcher.enqueue(event(1));
    dispatcher.enqueue(event(2));
    await settle();

    expect(exporter.payloads).toHaveLength(1);
    const payload = exporter.payloads[0];
    if (payload === undefined) { throw new Error('expected a stored payload'); }
    const decoded = await decodePayload(payload);
    expect(decoded).toEqual({ sentAt: 1000, sdk: sdkMeta, events: [event(1), event(2)] });
  });
});
