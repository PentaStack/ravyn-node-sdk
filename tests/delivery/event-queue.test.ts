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

  it('requeueFront prepends events in original order', () => {
    const queue = new EventQueue(10);
    queue.enqueue(event(3));
    queue.requeueFront([event(1), event(2)]);
    const batch = queue.dequeueBatch(3);
    expect(batch.map((e) => e.timestamp)).toEqual([1, 2, 3]);
  });

  it('requeueFront drops newest events on overflow, counting them', () => {
    const queue = new EventQueue(3);
    queue.enqueue(event(3));
    queue.enqueue(event(4));
    queue.requeueFront([event(1), event(2)]);
    expect(queue.droppedCount).toBe(1);
    const batch = queue.dequeueBatch(3);
    expect(batch.map((e) => e.timestamp)).toEqual([1, 2, 3]);
  });
});
