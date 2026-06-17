import { Observable, of } from 'rxjs';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import type {
  ArgumentsHost,
  CallHandler,
  ContextType,
  ExecutionContext,
  Type,
} from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { NestIntegration } from '../../src/integrations/nestjs/nest-integration';
import { PentastackInterceptor } from '../../src/integrations/nestjs/pentastack-interceptor';
import { PentastackExceptionFilter } from '../../src/integrations/nestjs/pentastack-exception-filter';
import { PentastackModule } from '../../src/integrations/nestjs/pentastack.module';
import { ContextAccessor } from '../../src/tracing/context-accessor';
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

const stubExecutionContext: ExecutionContext = {
  ...stubHost,
  getClass<T>(): Type<T> { return noop(); },
  getHandler(): Function { return noop(); },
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

beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
});

describe('PentastackInterceptor', () => {
  it('opens a valid OTel span context active inside the handler observable', () => {
    const interceptor = new PentastackInterceptor(new FixedRandomness(1));
    let captured: { traceId: string; spanId: string } | undefined;
    const handler: CallHandler = {
      handle: () =>
        new Observable<unknown>((subscriber) => {
          captured = new ContextAccessor().getSpanContext();
          subscriber.complete();
        }),
    };
    interceptor.intercept(stubExecutionContext, handler).subscribe();
    expect(captured?.traceId).toMatch(/^[a-f0-9]{32}$/);
    expect(captured?.spanId).toMatch(/^[a-f0-9]{16}$/);
  });

  it('still emits the handler value when randomness faults', () => {
    const throwingRandomness = new FixedRandomness(1);
    jest.spyOn(throwingRandomness, 'bytes').mockImplementation(() => {
      throw new Error('randomness fault');
    });
    const interceptor = new PentastackInterceptor(throwingRandomness);
    let emitted: unknown;
    interceptor.intercept(stubExecutionContext, { handle: () => of('value') }).subscribe((v) => {
      emitted = v;
    });
    expect(emitted).toBe('value');
  });
});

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
    const integration = new NestIntegration(new FixedRandomness(1));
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

  it('returns the same interceptor and filter instances across calls', () => {
    const integration = new NestIntegration(new FixedRandomness(1));
    expect(integration.getInterceptor()).toBe(integration.getInterceptor());
    expect(integration.getExceptionFilter()).toBe(integration.getExceptionFilter());
  });
});

describe('NestIntegration', () => {
  describeIntegrationContract('NestIntegration', () => new NestIntegration(new FixedRandomness(1)));
});

describe('PentastackModule', () => {
  it('forRoot returns a DynamicModule registering APP_INTERCEPTOR and APP_FILTER', () => {
    const integration = new NestIntegration(new FixedRandomness(1));
    const dynamicModule = PentastackModule.forRoot(integration);
    expect(dynamicModule.module).toBe(PentastackModule);
    const tokens = (dynamicModule.providers ?? []).map((p) => ('provide' in p ? p.provide : undefined));
    expect(tokens).toContain(APP_INTERCEPTOR);
    expect(tokens).toContain(APP_FILTER);
  });

  it('wires the integration interceptor and filter instances', () => {
    const integration = new NestIntegration(new FixedRandomness(1));
    const dynamicModule = PentastackModule.forRoot(integration);
    const values = (dynamicModule.providers ?? [])
      .filter((p) => 'useValue' in p)
      .map((p) => ('useValue' in p ? p.useValue : undefined));
    expect(values).toContain(integration.getInterceptor());
    expect(values).toContain(integration.getExceptionFilter());
  });
});
