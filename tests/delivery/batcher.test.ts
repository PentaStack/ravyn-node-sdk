import { Batcher } from '../../src/delivery/batcher';

describe('Batcher', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('flushes once when the batch size is reached', () => {
    const onFlush = jest.fn();
    const batcher = new Batcher(3, 5000, onFlush);

    batcher.add();
    batcher.add();
    expect(onFlush).not.toHaveBeenCalled();
    batcher.add();

    expect(onFlush).toHaveBeenCalledTimes(1);
  });

  it('flushes once when the interval elapses', () => {
    const onFlush = jest.fn();
    const batcher = new Batcher(100, 5000, onFlush);

    batcher.add();
    expect(onFlush).not.toHaveBeenCalled();

    jest.advanceTimersByTime(5000);

    expect(onFlush).toHaveBeenCalledTimes(1);
  });

  it('does not fire the interval after a size flush already drained it', () => {
    const onFlush = jest.fn();
    const batcher = new Batcher(2, 5000, onFlush);

    batcher.add();
    batcher.add();
    jest.advanceTimersByTime(5000);

    expect(onFlush).toHaveBeenCalledTimes(1);
  });

  it('never flushes again after stop', () => {
    const onFlush = jest.fn();
    const batcher = new Batcher(2, 5000, onFlush);

    batcher.stop();
    batcher.add();
    batcher.add();
    batcher.add();
    jest.advanceTimersByTime(5000);

    expect(onFlush).not.toHaveBeenCalled();
  });
});
