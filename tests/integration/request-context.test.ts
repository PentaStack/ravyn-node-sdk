import express from 'express';
import request from 'supertest';
import { context, trace } from '@opentelemetry/api';
import { resolveConfig } from '../../src/config/resolve-config';
import { createSdk } from '../../src/sdk';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { ExpressIntegration } from '../../src/integrations/express/express-integration';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
import { decodePayload } from '../support/decode-payload';

interface DecodedEvent {
  kind: string;
  context: { traceId?: string };
}

interface DecodedEnvelope {
  events: DecodedEvent[];
}

function isDecodedEnvelope(value: unknown): value is DecodedEnvelope {
  if (typeof value !== 'object' || value === null || !('events' in value)) {
    return false;
  }
  const { events }: { events: unknown } = value;
  return Array.isArray(events);
}

describe('request-context E2E', () => {
  let originalConsoleLog: typeof console.log;
  let originalStdoutWrite: typeof process.stdout.write;

  beforeEach(() => {
    originalConsoleLog = console.log;
    originalStdoutWrite = process.stdout.write;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    process.stdout.write = originalStdoutWrite;
    jest.restoreAllMocks();
    trace.disable();
  });

  it('correlates a log and an error from the same request under one traceId', async () => {
    const clock = new FakeClock(1000);
    const exporter = new InMemoryExporter();
    const sdk = createSdk(
      resolveConfig({ dsn: 'https://key@ingest.pentastack.io/1', service: 'checkout', environment: 'test' }),
      {
        clock,
        exporter,
        randomness: new FixedRandomness(1),
        signals: new FakeProcessSignals(),
        processErrors: new FakeProcessErrors(),
        processExit: new FakeProcessExit(),
      }
    );
    const integration = new ExpressIntegration();
    integration.setup(sdk);

    const tracer = trace.getTracer('test');
    const app = express();
    app.use((_req, res, next) => {
      const span = tracer.startSpan('req');
      res.on('finish', () => span.end());
      context.with(trace.setSpan(context.active(), span), next);
    });
    app.get('/', () => {
      console.log('hello');
      throw new Error('boom');
    });
    app.use(integration.errorHandler());
    app.use((_e: unknown, _req: express.Request, res: express.Response, _n: express.NextFunction) => {
      res.status(500).send('handled');
    });

    await request(app).get('/');
    await sdk.shutdown();

    const decoded = await Promise.all(exporter.payloads.map((p) => decodePayload(p)));
    const events = decoded.filter(isDecodedEnvelope).flatMap((d) => d.events);
    const logs = events.filter((e) => e.kind === 'log');
    const errors = events.filter((e) => e.kind === 'error');

    expect(logs).toHaveLength(1);
    expect(errors).toHaveLength(1);
    const logTrace = logs[0]?.context.traceId;
    const errTrace = errors[0]?.context.traceId;
    expect(logTrace).toBe(errTrace);
    expect(logTrace).toMatch(/^[a-f0-9]{32}$/);
    expect(logTrace).not.toMatch(/^0{32}$/);

    integration.teardown();
  });
});
