import type { ArgumentsHost, ContextType, HttpServer } from '@nestjs/common';
import { HttpException, NotFoundException } from '@nestjs/common';
import { APP_FILTER, HttpAdapterHost } from '@nestjs/core';
import { NestIntegration } from '../../src/integrations/nestjs/nest-integration';
import { RavynExceptionFilter } from '../../src/integrations/nestjs/ravyn-exception-filter';
import { RavynModule } from '../../src/integrations/nestjs/ravyn.module';
import { describeIntegrationContract } from './integration-contract.test';
import { FixedRandomness } from '../support/fixed-randomness';
import { createSdk, Sdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';

interface RecordedReply {
  body: unknown;
  status: number;
}

function fakeAdapter(recorded: RecordedReply[]): HttpServer {
  const adapter = {
    isHeadersSent: (): boolean => false,
    reply: (_response: unknown, body: unknown, status: number): void => {
      recorded.push({ body, status });
    },
    end: (): void => {},
  };
  return adapter as unknown as HttpServer;
}

function unusedHostMethod(): never {
  throw new Error('host method not exercised in these tests');
}

const stubHost: ArgumentsHost = {
  getArgs: <T extends unknown[] = unknown[]>(): T => [] as unknown as T,
  getArgByIndex: <T = unknown>(): T => ({}) as T,
  switchToRpc: unusedHostMethod,
  switchToHttp: unusedHostMethod,
  switchToWs: unusedHostMethod,
  getType: <TContext extends string = ContextType>(): TContext => 'http' as TContext,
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

describe('RavynExceptionFilter', () => {
  it('captures the exception and delegates the response to Nest instead of re-throwing', async () => {
    const sdk = realSdk();
    const spy = jest.spyOn(sdk, 'captureException');
    const recorded: RecordedReply[] = [];
    const filter = new RavynExceptionFilter(() => sdk, fakeAdapter(recorded));
    const error = new NotFoundException('missing');

    expect(() => filter.catch(error, stubHost)).not.toThrow();
    expect(spy).toHaveBeenCalledWith(error);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.status).toBe(404);
    await sdk.shutdown();
  });

  it('answers with a 500 response for a non-http exception', async () => {
    const sdk = realSdk();
    const recorded: RecordedReply[] = [];
    const filter = new RavynExceptionFilter(() => sdk, fakeAdapter(recorded));

    filter.catch(new Error('boom'), stubHost);
    expect(recorded[0]?.status).toBe(500);
    await sdk.shutdown();
  });

  it('still responds when captureException throws', async () => {
    const sdk = realSdk();
    jest.spyOn(sdk, 'captureException').mockImplementation(() => {
      throw new Error('sdk fault');
    });
    const recorded: RecordedReply[] = [];
    const filter = new RavynExceptionFilter(() => sdk, fakeAdapter(recorded));

    expect(() => filter.catch(new HttpException('nope', 418), stubHost)).not.toThrow();
    expect(recorded[0]?.status).toBe(418);
    await sdk.shutdown();
  });
});

describe('NestIntegration — wiring', () => {
  it('builds a filter that no-ops capture before setup and captures via the live sdk after setup', async () => {
    const integration = new NestIntegration();
    const recorded: RecordedReply[] = [];
    const filter = integration.createExceptionFilter(fakeAdapter(recorded));
    const error = new Error('boom');

    expect(() => filter.catch(error, stubHost)).not.toThrow();

    const sdk = realSdk();
    const spy = jest.spyOn(sdk, 'captureException');
    integration.setup(sdk);
    filter.catch(error, stubHost);
    expect(spy).toHaveBeenCalledWith(error);
    await sdk.shutdown();
  });
});

describe('NestIntegration', () => {
  describeIntegrationContract('NestIntegration', () => new NestIntegration());
});

describe('RavynModule', () => {
  it('forRoot returns a DynamicModule registering APP_FILTER', () => {
    const integration = new NestIntegration();
    const dynamicModule = RavynModule.forRoot(integration);
    expect(dynamicModule.module).toBe(RavynModule);
    const tokens = (dynamicModule.providers ?? []).map((p) => ('provide' in p ? p.provide : undefined));
    expect(tokens).toContain(APP_FILTER);
  });

  it('builds the exception filter from the injected http adapter', () => {
    const integration = new NestIntegration();
    const dynamicModule = RavynModule.forRoot(integration);
    const provider = (dynamicModule.providers ?? []).find(
      (p) => 'provide' in p && p.provide === APP_FILTER
    );
    if (!provider || !('useFactory' in provider)) {
      throw new Error('APP_FILTER factory provider missing');
    }
    expect(provider.inject).toContain(HttpAdapterHost);

    const recorded: RecordedReply[] = [];
    const adapterHost = { httpAdapter: fakeAdapter(recorded) } as unknown as HttpAdapterHost;
    const filter: unknown = provider.useFactory(adapterHost);
    expect(filter).toBeInstanceOf(RavynExceptionFilter);
  });
});
