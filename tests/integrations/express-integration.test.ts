import express from 'express';
import request from 'supertest';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { ExpressIntegration } from '../../src/integrations/express/express-integration';
import { FixedRandomness } from '../support/fixed-randomness';
import { createSdk, Sdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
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

beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
});

describe('ExpressIntegration — middleware', () => {
  it('opens a valid OTel span context active inside the route handler', async () => {
    const integration = new ExpressIntegration(new FixedRandomness(1));
    let seen: { traceId: string; spanId: string } | undefined;
    let routeRuns = 0;

    const app = express();
    app.use(integration.middleware());
    app.get('/', (_req, res) => {
      routeRuns += 1;
      const sc = trace.getSpanContext(context.active());
      seen = sc === undefined ? undefined : { traceId: sc.traceId, spanId: sc.spanId };
      res.status(200).send('ok');
    });

    await request(app).get('/');

    expect(routeRuns).toBe(1);
    expect(seen?.traceId).toMatch(/^[a-f0-9]{32}$/);
    expect(seen?.spanId).toMatch(/^[a-f0-9]{16}$/);
  });

  it('still advances the Express chain when span-context generation faults', async () => {
    const throwingRandomness = new FixedRandomness(1);
    jest.spyOn(throwingRandomness, 'bytes').mockImplementation(() => {
      throw new Error('randomness fault');
    });
    const integration = new ExpressIntegration(throwingRandomness);
    let routeRuns = 0;

    const app = express();
    app.use(integration.middleware());
    app.get('/', (_req, res) => {
      routeRuns += 1;
      res.status(200).send('ok');
    });

    const response = await request(app).get('/');

    expect(response.status).toBe(200);
    expect(routeRuns).toBe(1);
  });
});

describe('ExpressIntegration — errorHandler', () => {
  it('forwards the thrown error to sdk.captureException and propagates next(err)', async () => {
    const sdk = realSdk();
    const spy = jest.spyOn(sdk, 'captureException');
    const integration = new ExpressIntegration(new FixedRandomness(1));
    integration.setup(sdk);
    const err = new Error('boom');
    let propagated: unknown;

    const app = express();
    app.use(integration.middleware());
    app.get('/', () => {
      throw err;
    });
    app.use(integration.errorHandler());
    app.use((e: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      propagated = e;
      res.status(500).send('handled');
    });

    await request(app).get('/');
    await sdk.shutdown();

    expect(spy).toHaveBeenCalledWith(err);
    expect(propagated).toBe(err);
  });

  it('propagates next(err) even when captureException throws', async () => {
    const sdk = realSdk();
    jest.spyOn(sdk, 'captureException').mockImplementation(() => {
      throw new Error('sdk fault');
    });
    const integration = new ExpressIntegration(new FixedRandomness(1));
    integration.setup(sdk);
    const err = new Error('boom');
    let propagated: unknown;

    const app = express();
    app.use(integration.middleware());
    app.get('/', () => {
      throw err;
    });
    app.use(integration.errorHandler());
    app.use((e: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      propagated = e;
      res.status(500).send('handled');
    });

    const response = await request(app).get('/');
    await sdk.shutdown();

    expect(response.status).toBe(500);
    expect(propagated).toBe(err);
  });
});
