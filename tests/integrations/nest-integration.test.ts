import type { ArgumentsHost, ContextType } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { NestIntegration } from '../../src/integrations/nestjs/nest-integration';
import { PentastackExceptionFilter } from '../../src/integrations/nestjs/pentastack-exception-filter';
import { PentastackModule } from '../../src/integrations/nestjs/pentastack.module';
import { describeIntegrationContract } from './integration-contract.test';
import { FixedRandomness } from '../support/fixed-randomness';
import { createSdk, Sdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';

function noop(): never {
  throw new Error('stub not implemented');
}

const stubHost: ArgumentsHost = {
  getArgs: noop,
  getArgByIndex: noop,
  switchToRpc: noop,
  switchToHttp: noop,
  switchToWs: noop,
  getType<TContext extends string = ContextType>(): TContext { return noop(); },
};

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

describe('PentastackExceptionFilter', () => {
  it('forwards the exception to the live sdk and re-throws it', async () => {
    const sdk = realSdk();
    const spy = jest.spyOn(sdk, 'captureException');
    const filter = new PentastackExceptionFilter(() => sdk);
    const err = new Error('boom');
    expect(() => filter.catch(err, stubHost)).toThrow(err);
    expect(spy).toHaveBeenCalledWith(err);
    await sdk.shutdown();
  });

  it('re-throws even when captureException throws', async () => {
    const sdk = realSdk();
    jest.spyOn(sdk, 'captureException').mockImplementation(() => {
      throw new Error('sdk fault');
    });
    const filter = new PentastackExceptionFilter(() => sdk);
    const err = new Error('boom');
    expect(() => filter.catch(err, stubHost)).toThrow(err);
    await sdk.shutdown();
  });
});

describe('NestIntegration — wiring', () => {
  it('exception filter no-ops before setup and captures via the live sdk after setup', async () => {
    const integration = new NestIntegration();
    const filter = integration.getExceptionFilter();
    const err = new Error('boom');
    expect(() => filter.catch(err, stubHost)).toThrow(err);

    const sdk = realSdk();
    const spy = jest.spyOn(sdk, 'captureException');
    integration.setup(sdk);
    expect(() => filter.catch(err, stubHost)).toThrow(err);
    expect(spy).toHaveBeenCalledWith(err);
    await sdk.shutdown();
  });

  it('returns the same exception filter instance across calls', () => {
    const integration = new NestIntegration();
    expect(integration.getExceptionFilter()).toBe(integration.getExceptionFilter());
  });
});

describe('NestIntegration', () => {
  describeIntegrationContract('NestIntegration', () => new NestIntegration());
});

describe('PentastackModule', () => {
  it('forRoot returns a DynamicModule registering APP_FILTER', () => {
    const integration = new NestIntegration();
    const dynamicModule = PentastackModule.forRoot(integration);
    expect(dynamicModule.module).toBe(PentastackModule);
    const tokens = (dynamicModule.providers ?? []).map((p) => ('provide' in p ? p.provide : undefined));
    expect(tokens).toContain(APP_FILTER);
  });

  it('wires the integration exception filter instance', () => {
    const integration = new NestIntegration();
    const dynamicModule = PentastackModule.forRoot(integration);
    const values = (dynamicModule.providers ?? [])
      .filter((p) => 'useValue' in p)
      .map((p) => ('useValue' in p ? p.useValue : undefined));
    expect(values).toContain(integration.getExceptionFilter());
  });
});
