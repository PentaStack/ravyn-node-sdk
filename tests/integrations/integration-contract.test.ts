import { Integration } from '../../src/integrations/integration';
import { ExpressIntegration } from '../../src/integrations/express/express-integration';
import { createSdk, Sdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';

function realSdk(): Sdk {
  return createSdk(resolveConfig({ dsn: 'https://k@i.io/1' }), {
    clock: new FakeClock(0),
    exporter: new InMemoryExporter(),
    randomness: new FixedRandomness(1),
    signals: new FakeProcessSignals(),
    processErrors: new FakeProcessErrors(),
    processExit: new FakeProcessExit(),
  });
}

export function describeIntegrationContract(name: string, factory: () => Integration): void {
  describe(`${name} — Integration contract`, () => {
    const sdks: Sdk[] = [];

    function trackedSdk(): Sdk {
      const sdk = realSdk();
      sdks.push(sdk);
      return sdk;
    }

    afterAll(async () => {
      await Promise.all(sdks.map((s) => s.shutdown()));
    });

    it('exposes a non-empty name after setup(sdk)', () => {
      const integration = factory();
      integration.setup(trackedSdk());
      expect(integration.name.length).toBeGreaterThan(0);
    });

    it('can setup again after teardown without throwing', () => {
      const integration = factory();
      integration.setup(trackedSdk());
      integration.teardown();
      expect(() => integration.setup(trackedSdk())).not.toThrow();
    });

    it('teardown() before setup() does not throw', () => {
      const integration = factory();
      expect(() => integration.teardown()).not.toThrow();
    });
  });
}

describe('ExpressIntegration', () => {
  describeIntegrationContract('ExpressIntegration', () => new ExpressIntegration(new FixedRandomness(1)));
});
