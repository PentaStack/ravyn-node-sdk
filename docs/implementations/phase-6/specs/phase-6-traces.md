# Spec: Phase 6 — Traces

> Status: **APPROVED.** Companion to
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) (the contract) and
> [`../../../ROADMAP.md`](../../../ROADMAP.md) Phase 6 (the scope). Builds directly on
> Phase 5 (OTel context wiring, ContextAccessor, ContextEnricher, ExpressIntegration,
> shared Dispatcher).

## Objective

Add distributed tracing so a single HTTP request produces a linked span tree (http →
handler → db) visible at the collector, with every log and error on that request sharing
the span's `traceId`.

Phase 5 established the OTel Context API (AsyncLocalStorage-backed propagation) and
`ContextAccessor`, which already reads both bare `SpanContext` values (Phase 5) and real
`Span` objects (Phase 6). Phase 6 wires the real `TracerProvider` so those `Span` objects
exist, and adapts them into the shared `Dispatcher` so all four signals share one queue,
one retry policy, one circuit breaker, and one endpoint.

The headline demo: one request shows a span tree (http → handler → pg/redis) at the
collector. Every log and error captured during the request carries the **same `traceId`**
as the root HTTP span.

**User:** SDK author (us), validating trace correlation. **Success:** Phase 6 success
criteria below all pass.

**In scope (ROADMAP Phase 6):**

- `SpanRecord` model (`src/model/span-record.ts`) — new `TelemetryEvent` subtype for
  OTel span data. Fields: `kind: 'span'`, `timestamp: number` (span `startTime`),
  `context: EventContext` (with `traceId`, `spanId` always populated), `name: string`,
  `parentSpanId?: string`, `startTime: number`, `endTime: number`, `duration: number`,
  `status: SpanStatus`, `attributes: Attributes`. `Kind` union extended to include `'span'`.
- `OtelSpanExporter` (`src/tracing/otel-span-exporter.ts`) — implements OTel's
  `SpanExporter` interface. Translates each `ReadableSpan` into a `SpanRecord`, wraps
  the batch in our `Envelope`, and calls `Dispatcher.export(envelope)`. `shutdown()` is a
  no-op (lifecycle owned by `TracingBridge`). No logic beyond translation — the `Dispatcher`
  owns retry, circuit-breaker, and queueing.
- `TracingBridge` (`src/tracing/tracing-bridge.ts`) — owns the OTel `NodeTracerProvider`
  lifecycle. Accepts `Dispatcher`, `SdkConfig`, and `Clock` via constructor. `setup()`:
  builds a `Resource` from `service.name`, `service.version`, `deployment.environment`
  semantic-convention attributes; configures `TraceIdRatioBasedSampler` from
  `config.sampling.traces` (default `1.0`); creates `NodeTracerProvider` with the resource
  and sampler; adds a `BatchSpanProcessor(OtelSpanExporter)`; registers W3C
  `CompositePropagator` (`TraceContextPropagator` + `W3CBaggagePropagator`);
  calls `provider.register()` to set it as the global OTel provider. `teardown()` calls
  `provider.shutdown()`.
- OTel auto-instrumentation (`src/tracing/tracing-bridge.ts`) — `registerInstrumentations`
  called inside `TracingBridge.setup()` with `HttpInstrumentation`, `ExpressInstrumentation`
  (and optionally `PgInstrumentation`, `RedisInstrumentation` if packages present —
  guarded by try/catch import). No user-facing API for this; it is wired internally.
- `createSdk` wiring (`src/sdk.ts`) — `TracingBridge` constructed and `setup()` called after
  `AsyncLocalStorageContextManager` is registered (Phase 5) and before sources are installed.
  `TracingBridge.teardown()` registered in `Lifecycle` shutdown sequence.
- New `npm` dependencies:
  - `@opentelemetry/sdk-trace-node` — `NodeTracerProvider`, `BatchSpanProcessor`.
  - `@opentelemetry/resources` — `Resource`.
  - `@opentelemetry/semantic-conventions` — `SEMRESATTRS_*` constants.
  - `@opentelemetry/instrumentation-http` — HTTP auto-instrumentation.
  - `@opentelemetry/instrumentation-express` — Express auto-instrumentation.
  - `@opentelemetry/sdk-trace-base` — `ReadableSpan`, `SpanExporter` types (re-exported by
    `sdk-trace-node` but needed for types in `OtelSpanExporter`).
- `SdkConfig` / `SdkOptions` extended — `sampling?: { traces?: number }` (0–1 ratio;
  default `1.0` = sample everything). `resolveConfig` passes it through.
- E2E test (`tests/integration/traces.test.ts`) — spins up a real Express app with
  `TracingBridge` + `ExpressIntegration`, fires an HTTP GET via `supertest`, asserts: (a)
  at least one `SpanRecord` in the in-memory exporter; (b) the `SpanRecord.context.traceId`
  equals the `traceId` on any `LogRecord` emitted during the same request; (c) span
  `startTime < endTime`; (d) `name` is non-empty.
- Sample-app update — wire `TracingBridge` in `sample-app/index.ts` to demonstrate the
  span tree.

**Already shipped (consumed, not rebuilt):** full Phase 1-5 stack — `Dispatcher`, `Exporter`
port, `Envelope`, `TelemetryEvent`/`EventContext`, `LogRecord`, `ErrorEvent`, `Attributes`,
`ContextAccessor`, `ContextEnricher`, `ExpressIntegration`, `AsyncLocalStorageContextManager`
registration, `guard()`/`guardAsync()`, `Clock`, `Diagnostics`, `Lifecycle`, `Sdk`/`Sink`,
`Pipeline`, `Registry`, `Dsn`, `SdkConfig`, all delivery-layer classes, sample app + collector.

**Explicitly out of scope (deferred):**

- `OtelMetricExporter` / `MetricsBridge` / `RuntimeMetrics` → Phase 7.
- Tail sampling → server-side decision, deferred.
- `PiiRedactor`, `LevelFilter`, `RateSampler` → Phase 8.
- Custom user-facing tracer API (`sdk.getTracer()`) → Phase 9 or on demand.
- Bunyan, log4js, Fastify, Koa sources/integrations → on demand.
- Disk-backed queue → on demand.

## Tech Stack

- **Language:** TypeScript, `strict` mode. Zero-tolerance rules from `CLAUDE.md` apply.
- **Runtime:** Node 18+.
- **New regular dependencies:**
  - `@opentelemetry/sdk-trace-node` (any v1+)
  - `@opentelemetry/sdk-trace-base` (any v1+)
  - `@opentelemetry/resources` (any v1+)
  - `@opentelemetry/semantic-conventions` (any v1+)
  - `@opentelemetry/instrumentation-http` (any v0.x / v1+)
  - `@opentelemetry/instrumentation-express` (any v0.x / v1+)
- **Existing dependencies used:** `@opentelemetry/api` (already in deps).
- **Build:** tsup — no new entry points; all tracing code lives under the root `.` export.
- **Test:** Jest (unchanged).

## Commands

```
Build:        npm run build
Type-check:   npm run typecheck
Test:         npm test
Single test:  npx jest <path> -t "<test name>"
Dev app:      npm run dev
Collector:    npm run collector
```

## Project Structure

New and modified files only. **New** = new file; **(extended)** = existing file gains code.

```
src/
  model/
    telemetry-event.ts            # Kind union: add 'span'                  (extended)
    span-record.ts                # SpanRecord interface                    (NEW)
  config/
    options.ts                    # + sampling?: { traces?: number }        (extended)
    config.ts                     # + sampling?: { traces?: number }        (extended)
    resolve-config.ts             # + pass sampling through                 (extended)
  tracing/
    context-accessor.ts           # unchanged (already reads real spans)
    otel-span-exporter.ts         # OtelSpanExporter: SpanExporter → Dispatcher  (NEW)
    tracing-bridge.ts             # TracingBridge: TracerProvider lifecycle       (NEW)
  sdk.ts                          # + TracingBridge setup/teardown         (extended)

tests/
  tracing/
    otel-span-exporter.test.ts    # translation unit tests                  (NEW)
    tracing-bridge.test.ts        # bridge wiring tests                     (NEW)
  integration/
    traces.test.ts                # E2E: HTTP request → span tree + traceId (NEW)

sample-app/
  index.ts                        # + TracingBridge wiring                  (extended)
```

## Code Style

Key snippets for patterns new in Phase 6.

**`SpanRecord` — new TelemetryEvent subtype:**

```ts
import { TelemetryEvent } from './telemetry-event';
import { Attributes } from './attributes';

export interface SpanStatus {
  code: number;
  message?: string;
}

export interface SpanRecord extends TelemetryEvent {
  readonly kind: 'span';
  readonly name: string;
  readonly parentSpanId?: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly duration: number;
  readonly status: SpanStatus;
  readonly attributes: Attributes;
}
```

`context.traceId` and `context.spanId` on `SpanRecord` are always populated (spans
always have valid IDs). `timestamp` maps to `startTime` for pipeline compatibility.

**`OtelSpanExporter` — adapts OTel spans into Dispatcher:**

```ts
import { ExportResult, ExportResultCode } from '@opentelemetry/core';
import { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-base';
import { Dispatcher } from '../delivery/dispatcher';
import { Clock } from '../foundation/clock';
import { Envelope } from '../model/envelope';
import { SpanRecord } from '../model/span-record';
import { EventContext } from '../model/event-context';
import { SdkConfig } from '../config/config';

export class OtelSpanExporter implements SpanExporter {
  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig,
    private readonly clock: Clock
  ) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    const events: SpanRecord[] = spans.map(span => this.toSpanRecord(span));
    const envelope: Envelope = Object.freeze({
      sentAt: this.clock.now(),
      sdk: { name: '@pentastack/sdk', version: '0.1.0' },
      events,
    });
    this.dispatcher.export(envelope).then(
      result => resultCallback(result),
      () => resultCallback({ code: ExportResultCode.FAILED })
    );
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }

  private toSpanRecord(span: ReadableSpan): SpanRecord {
    const traceId = span.spanContext().traceId;
    const spanId = span.spanContext().spanId;
    const startTime = hrTimeToMs(span.startTime);
    const endTime = hrTimeToMs(span.endTime);
    const context: EventContext = Object.freeze({
      traceId,
      spanId,
      service: this.config.service,
      environment: this.config.environment,
      ...(this.config.release !== undefined && { release: this.config.release }),
    });
    return Object.freeze({
      kind: 'span',
      timestamp: startTime,
      context,
      name: span.name,
      ...(span.parentSpanId !== undefined && { parentSpanId: span.parentSpanId }),
      startTime,
      endTime,
      duration: endTime - startTime,
      status: Object.freeze({ code: span.status.code, ...(span.status.message !== undefined && { message: span.status.message }) }),
      attributes: span.attributes as Attributes,
    });
  }
}

function hrTimeToMs([seconds, nanoseconds]: [number, number]): number {
  return seconds * 1000 + nanoseconds / 1_000_000;
}
```

**`TracingBridge` — owns the NodeTracerProvider lifecycle:**

```ts
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { Resource } from '@opentelemetry/resources';
import { SEMRESATTRS_SERVICE_NAME, SEMRESATTRS_SERVICE_VERSION, SEMRESATTRS_DEPLOYMENT_ENVIRONMENT } from '@opentelemetry/semantic-conventions';
import { TraceIdRatioBasedSampler } from '@opentelemetry/sdk-trace-base';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { CompositePropagator, W3CBaggagePropagator } from '@opentelemetry/core';
import { propagation } from '@opentelemetry/api';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { Dispatcher } from '../delivery/dispatcher';
import { SdkConfig } from '../config/config';
import { Clock } from '../foundation/clock';
import { OtelSpanExporter } from './otel-span-exporter';

export class TracingBridge {
  private provider: NodeTracerProvider | undefined;

  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig,
    private readonly clock: Clock
  ) {}

  setup(): void {
    const ratio = this.config.sampling?.traces ?? 1.0;
    const resource = new Resource({
      [SEMRESATTRS_SERVICE_NAME]: this.config.service,
      [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: this.config.environment,
      ...(this.config.release !== undefined && {
        [SEMRESATTRS_SERVICE_VERSION]: this.config.release,
      }),
    });
    this.provider = new NodeTracerProvider({
      resource,
      sampler: new TraceIdRatioBasedSampler(ratio),
    });
    this.provider.addSpanProcessor(
      new BatchSpanProcessor(new OtelSpanExporter(this.dispatcher, this.config, this.clock))
    );
    propagation.setGlobalPropagator(
      new CompositePropagator({
        propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
      })
    );
    registerInstrumentations({
      instrumentations: [new HttpInstrumentation(), new ExpressInstrumentation()],
      tracerProvider: this.provider,
    });
    this.provider.register();
  }

  teardown(): Promise<void> {
    return this.provider?.shutdown() ?? Promise.resolve();
  }
}
```

## Testing Strategy

- **`OtelSpanExporter` unit tests** — construct with fake `Dispatcher` and `Clock`; pass
  synthetic `ReadableSpan` objects; assert (a) `Dispatcher.export` called once with an
  `Envelope`; (b) each `SpanRecord` has correct `traceId`, `spanId`, `name`, `duration`,
  `status`; (c) `hrTime` is converted to milliseconds correctly; (d) `shutdown()` resolves
  without calling `Dispatcher`.
- **`TracingBridge` unit tests** — verify `setup()` registers a global `TracerProvider`
  (use `trace.getTracerProvider()` from `@opentelemetry/api` to assert it is no longer the
  NoopTracerProvider); verify `teardown()` calls `provider.shutdown()`. Use a fake
  `Dispatcher`.
- **E2E test** (`traces.test.ts`) — builds real `Sdk` with `TracingBridge` + in-memory
  exporter override + `ExpressIntegration`; fires `GET /` via `supertest` that logs a line;
  asserts:
  - At least one `SpanRecord` captured with `kind === 'span'`.
  - `spanRecord.context.traceId` equals `logRecord.context.traceId`.
  - `spanRecord.startTime < spanRecord.endTime`.
  - `spanRecord.name` is non-empty.
- **No regressions:** all Phase 1-5 tests pass unchanged.
- **Determinism:** no real network. E2E uses in-memory exporter + `supertest`. `BatchSpanProcessor`
  flushed explicitly after request in E2E test (call `provider.forceFlush()` or use
  `SimpleSpanProcessor` in test mode).
- **Coverage:** 85% program-wide target.

## Boundaries

**Always:**

- `TracingBridge.setup()` called in `createSdk` after `AsyncLocalStorageContextManager`
  registration and before any sources are installed (so auto-instrumentation patches HTTP
  before the first request).
- `OtelSpanExporter.export()` never throws into OTel — wrap body in try/catch and call
  `resultCallback({ code: ExportResultCode.FAILED })` on error.
- `SpanRecord` and `Envelope` are frozen value objects.
- `TracingBridge.teardown()` registered in `Lifecycle` shutdown so spans are flushed before
  process exit.
- Strongly typed (no `any`, no `as`), no comments, one thing per file, role-based names.
- `npm run typecheck` and `npm test` clean before commit.

**Ask first:**

- Adding pg, redis, or other instrumentation packages (add only what the sample app
  actually demonstrates).
- Changing the `Dispatcher.export` signature.

**Never:**

- Call `provider.register()` at module import time.
- Let `OtelSpanExporter.export()` surface a rejection to the OTel SDK.
- Add tail sampling (server-side; deferred).
- Add `OtelMetricExporter` or `MetricsBridge` here (Phase 7).
- Use `as any` to coerce OTel types.

## Success Criteria

1. `npm run build` and `npm run typecheck` are clean.
2. **`SpanRecord`:** `Kind` union includes `'span'`; `SpanRecord` implements `TelemetryEvent`
   with all required fields frozen.
3. **`OtelSpanExporter`:** translates `ReadableSpan[]` → `Envelope` of `SpanRecord` events
   with correct `traceId`, `spanId`, `name`, `duration`, `status` — asserted by
   `otel-span-exporter.test.ts`.
4. **`TracingBridge`:** after `setup()`, `trace.getTracerProvider()` returns a
   `NodeTracerProvider` (not the noop); after `teardown()`, provider is shut down — asserted
   by `tracing-bridge.test.ts`.
5. **E2E (headline demo):** `traces.test.ts` confirms a single Express request produces at
   least one `SpanRecord` whose `context.traceId` matches the `LogRecord.context.traceId`
   emitted during the same request.
6. **W3C propagation:** incoming `traceparent` header is honored — a parent traceId in the
   header becomes the `traceId` of the root span (asserted in E2E or dedicated test).
7. **No regressions:** all Phase 1-5 tests pass unchanged.
8. **Sampling config:** `sampling.traces: 0` produces zero `SpanRecord` events; `1.0`
   produces one per request — asserted by a unit test on `TracingBridge`.
