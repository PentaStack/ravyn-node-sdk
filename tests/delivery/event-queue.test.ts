import { EventQueue } from '../../src/delivery/event-queue';
import { TelemetryEvent } from '../../src/model/telemetry-event';

function event(timestamp: number): TelemetryEvent {
  return {
    kind: 'log',
    timestamp,
    context: { service: 'checkout', environment: 'test' },
  };
}

describe('EventQueue', () => {
  it('dequeues events in FIFO order up to the requested size', () => {
    const queue = new EventQueue(10);
    queue.enqueue(event(1));
    queue.enqueue(event(2));
    queue.enqueue(event(3));

    expect(queue.dequeueBatch(2)).toEqual([event(1), event(2)]);
    expect(queue.size).toBe(1);
  });

  it('drops the oldest event and counts it when full', () => {
    const queue = new EventQueue(2);
    queue.enqueue(event(1));
    queue.enqueue(event(2));
    queue.enqueue(event(3));

    expect(queue.droppedCount).toBe(1);
    expect(queue.dequeueBatch(10)).toEqual([event(2), event(3)]);
    expect(queue.isEmpty).toBe(true);
  });
});
