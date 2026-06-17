import { BaseLogSource } from '../../src/capture/base-log-source';
import { Sink } from '../../src/capture/sink';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';

class FakeLogSource extends BaseLogSource {
  readonly name = 'fake';
  installCallCount = 0;
  disposeCallCount = 0;

  protected doInstall(): void {
    this.installCallCount += 1;
  }

  protected doDispose(): void {
    this.disposeCallCount += 1;
  }
}

function makeSource(): { source: FakeLogSource; sink: FakeSink; diagnostics: TestDiagnostics } {
  const sink = new FakeSink();
  const diagnostics = new TestDiagnostics();
  const source = new FakeLogSource(sink, new FakeClock(0), 'svc', 'test', diagnostics);
  return { source, sink, diagnostics };
}

describe('BaseLogSource', () => {
  it('calls doInstall once on first install', () => {
    const { source } = makeSource();
    source.install();
    expect(source.installCallCount).toBe(1);
  });

  it('does not call doInstall again on a second install and emits a warning', () => {
    const { source, diagnostics } = makeSource();
    source.install();
    source.install();
    expect(source.installCallCount).toBe(1);
    expect(diagnostics.warnings).toHaveLength(1);
  });

  it('calls doDispose once after install then dispose', () => {
    const { source } = makeSource();
    source.install();
    source.dispose();
    expect(source.disposeCallCount).toBe(1);
  });

  it('does not call doDispose when dispose is called before install', () => {
    const { source } = makeSource();
    source.dispose();
    expect(source.disposeCallCount).toBe(0);
  });

  it('calls doInstall again after dispose then install', () => {
    const { source } = makeSource();
    source.install();
    source.dispose();
    source.install();
    expect(source.installCallCount).toBe(2);
  });
});
