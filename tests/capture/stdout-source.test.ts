import fs from 'node:fs';
import { StdoutSource } from '../../src/capture/sources/stdout-source';
import { Sink } from '../../src/capture/sink';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';

describe('StdoutSource', () => {
  let originalWrite: typeof process.stdout.write;
  let originalFsWrite: typeof fs.write;
  let originalFsWriteSync: typeof fs.writeSync;

  beforeEach(() => {
    originalWrite = process.stdout.write;
    originalFsWrite = fs.write;
    originalFsWriteSync = fs.writeSync;
  });

  afterEach(() => {
    process.stdout.write = originalWrite;
    fs.write = originalFsWrite;
    fs.writeSync = originalFsWriteSync;
  });

  it('captures plain text as a stdout LogRecord with trimmed message', () => {
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(1234),
      'checkout',
      'prod',
      new TestDiagnostics()
    );
    source.install();
    process.stdout.write('hello\n');
    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({
      kind: 'log',
      source: 'stdout',
      level: 'info',
      timestamp: 1234,
      message: 'hello',
    });
    expect(Object.isFrozen(sink.events[0])).toBe(true);
  });

  it('routes a Pino-shaped JSON line to a structured pino record with mapped level', () => {
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(7),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    process.stdout.write(
      JSON.stringify({
        level: 50,
        time: 1,
        pid: 2,
        hostname: 'h',
        msg: 'boom',
        orderId: 'o-1',
      }) + '\n'
    );
    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({
      kind: 'log',
      source: 'pino',
      level: 'error',
      timestamp: 7,
      message: 'boom',
      attributes: { orderId: 'o-1' },
    });
  });

  it('skips Winston-shaped JSON (message + level present), owned by WinstonSource', () => {
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    process.stdout.write(
      JSON.stringify({ message: 'x', level: 'info' }) + '\n'
    );
    expect(sink.events).toHaveLength(0);
  });

  it('captures malformed JSON as raw text', () => {
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    process.stdout.write('{bad\n');
    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({ source: 'stdout', message: '{bad' });
  });

  it('captures a Pino line written via fs.write to the stdout fd (Path 2)', () => {
    const fd = process.stdout.fd;
    const forwarded = jest.fn(() => undefined);
    fs.write = forwarded as unknown as typeof fs.write;
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(3),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    const line = Buffer.from(
      JSON.stringify({ level: 30, msg: 'fs path', region: 'eu' }) + '\n'
    );
    fs.write(fd, line, () => undefined);
    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({
      source: 'pino',
      level: 'info',
      message: 'fs path',
      attributes: { region: 'eu' },
    });
    expect(forwarded).toHaveBeenCalled();
  });

  it('captures a Pino line written via fs.writeSync to the stdout fd', () => {
    const fd = process.stdout.fd;
    const forwarded = jest.fn(() => 1);
    fs.writeSync = forwarded as unknown as typeof fs.writeSync;
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    fs.writeSync(
      fd,
      Buffer.from(JSON.stringify({ level: 40, msg: 'sync warn' }) + '\n')
    );
    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({
      source: 'pino',
      level: 'warn',
      message: 'sync warn',
    });
  });

  it('ignores fs writes to file descriptors other than stdout', () => {
    const otherFd = 7;
    const forwarded = jest.fn(() => 5);
    fs.writeSync = forwarded as unknown as typeof fs.writeSync;
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    fs.writeSync(otherFd, Buffer.from('to a file\n'));
    expect(sink.events).toHaveLength(0);
    expect(forwarded).toHaveBeenCalledWith(otherFd, expect.anything());
  });

  it('guards re-entry: a Path-1 write that internally flushes via fs.write is captured once', () => {
    const fd = process.stdout.fd;
    const realFsWrite = jest.fn(() => undefined);
    fs.write = realFsWrite as unknown as typeof fs.write;
    const line = JSON.stringify({ level: 30, msg: 'once' }) + '\n';
    process.stdout.write = ((chunk: string): boolean => {
      fs.write(fd, Buffer.from(chunk), () => undefined);
      return true;
    }) as typeof process.stdout.write;
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    process.stdout.write(line);
    expect(sink.events).toHaveLength(1);
    expect(sink.events[0]).toMatchObject({ source: 'pino', message: 'once' });
  });

  it('skips fs.write capture while the WriteGuard is active', () => {
    const fd = process.stdout.fd;
    const forwarded = jest.fn(() => undefined);
    fs.write = forwarded as unknown as typeof fs.write;
    const sink = new FakeSink();
    const source = new StdoutSource(
      sink,
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics(),
      { active: true }
    );
    source.install();
    fs.write(
      fd,
      Buffer.from(JSON.stringify({ level: 30, msg: 'x' }) + '\n'),
      () => undefined
    );
    expect(sink.events).toHaveLength(0);
    expect(forwarded).toHaveBeenCalled();
  });

  it('restores process.stdout.write after dispose()', () => {
    const before = process.stdout.write;
    const source = new StdoutSource(
      new FakeSink(),
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    expect(process.stdout.write).not.toBe(before);
    source.dispose();
    expect(process.stdout.write).toBe(before);
  });

  it('restores fs.write and fs.writeSync after dispose()', () => {
    const beforeWrite = fs.write;
    const beforeWriteSync = fs.writeSync;
    const source = new StdoutSource(
      new FakeSink(),
      new FakeClock(0),
      'c',
      't',
      new TestDiagnostics()
    );
    source.install();
    expect(fs.write).not.toBe(beforeWrite);
    expect(fs.writeSync).not.toBe(beforeWriteSync);
    source.dispose();
    expect(fs.write).toBe(beforeWrite);
    expect(fs.writeSync).toBe(beforeWriteSync);
  });

  it('always writes the original text even when the sink throws, and never throws into the caller', () => {
    const written = jest.fn(() => true);
    process.stdout.write = written as typeof process.stdout.write;
    const diagnostics = new TestDiagnostics();
    const throwingSink: Sink = {
      emit: () => {
        throw new Error('boom');
      },
    };
    const source = new StdoutSource(
      throwingSink,
      new FakeClock(0),
      'c',
      't',
      diagnostics
    );
    source.install();
    expect(() => process.stdout.write('payload\n')).not.toThrow();
    expect(written).toHaveBeenCalledWith('payload\n', undefined, undefined);
    expect(diagnostics.errorCount).toBe(1);
  });
});
