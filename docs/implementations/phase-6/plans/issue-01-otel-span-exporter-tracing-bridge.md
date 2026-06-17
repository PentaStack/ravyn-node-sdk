# Plan: Issue 1 — `SpanRecord` model + `OtelSpanExporter` + `TracingBridge` + `createSdk` wiring

> Slice of [`../specs/phase-6-traces.md`](../specs/phase-6-traces.md).
> Issue: [`../issues/01-otel-span-exporter-tracing-bridge.md`](../issues/01-otel-span-exporter-tracing-bridge.md).
> Contract: [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §11 (delivery layer),
> §12 (OTel integration), §13 (composition root). Zero-tolerance rules:
> [`../../../../CLAUDE.md`](../../../../CLAUDE.md).

## Context

Phase 5 is committed: the OTel Context API is ALS-backed (`AsyncLocalStorageContextManager`
registered in `createSdk`), `ContextAccessor` reads the active span context, `ContextEnricher`
stamps `traceId`/`spanId` onto every log/error, and `ExpressIntegration` sets a bare
`SpanContext` on the active context. What Phase 5 lacks is a real `TracerProvider` — so
`trace.getActiveSpan()` returns nothing and no `Span` objects exist.

Issue 1 wires the real `TracerProvider` and the adapter that feeds its spans into the shared
`Dispatcher`. It ships **core tracing infrastructure only** — the `SpanRecord` domain model, the
`OtelSpanExporter` adapter, the `TracingBridge` provider-lifecycle owner, and the `createSdk`
wiring. **Auto-instrumentation (`registerInstrumentations` with HTTP/Express) and the E2E test
are Issue 2** and must not be pulled forward.

The relevant slice of the codebase Issue 1 builds on:

```
src/
  types/
    attributes.ts          # Attributes = Record<string, unknown>          (consumed)
  model/
    telemetry-event.ts     # Kind union + TelemetryEvent base               (extended)
    event-context.ts       # EventContext { service; environment; release?; traceId?; spanId? }
    envelope.ts            # Envelope { sentAt; sdk; events }               (consumed)
    span-record.ts         # does NOT exist yet                            (NEW)
  config/
    options.ts             # SdkOptions                                     (extended)
    config.ts              # SdkConfig                                      (extended)
    resolve-config.ts      # resolveConfig(options): SdkConfig — frozen     (extended)
  delivery/
    dispatcher.ts          # Dispatcher.enqueue(event) / flush() / drainForShutdown()  (consumed)
  foundation/
    clock.ts               # Clock { now(): number }                       (consumed)
    lifecycle.ts           # Lifecycle(signals, registrar, flush, ...)     (consumed via wiring)
  tracing/
    context-accessor.ts    # ContextAccessor (Phase 5)                     (untouched)
    otel-span-exporter.ts  # does NOT exist yet                            (NEW)
    tracing-bridge.ts      # does NOT exist yet                            (NEW)
  sdk.ts                   # createSdk(config, deps): Sdk — composition root (extended)
tests/
  support/
    fake-clock.ts          # FakeClock implements Clock — fake template
```

Exact current shapes (verbatim) that this issue touches or depends on:

```ts
// src/model/telemetry-event.ts
import { EventContext } from './event-context';

export type Kind = 'log' | 'error' | 'trace' | 'metric';

export interface TelemetryEvent {
  kind: Kind;
  timestamp: number;
  context: EventContext;
}
```

```ts
// src/types/attributes.ts
export type Attributes = Record<string, unknown>;
```

```ts
// src/model/event-context.ts  (Phase 5 — traceId/spanId/release already present)
export interface EventContext {
  service: string;
  environment: string;
  release?: string;
  traceId?: string;
  spanId?: string;
}
```

```ts
// src/config/config.ts — release? already added in Phase 5
export interface SdkConfig {
  dsn: Dsn;
  service: string;
  environment: string;
  release?: string;
  enabled: boolean;
  debug: boolean;
  transport: TransportConfig;
}
```

```ts
// src/config/options.ts — release? already added in Phase 5
export interface SdkOptions {
  dsn: string;
  service?: string;
  environment?: string;
  release?: string;
  enabled?: boolean;
  debug?: boolean;
  transport?: TransportOptions;
}
```

The `Dispatcher` surface the adapter actually talks to:

```ts
// src/delivery/dispatcher.ts (excerpt)
enqueue(event: TelemetryEvent): void { this.queue.enqueue(event); this.batcher?.add(); }
flush(): Promise<void> { ... }
drainForShutdown(): Promise<void> { ... }
```

`createSdk` already registers the ALS context manager before installing sources, builds the
`Pipeline([contextEnricher])`, `Dispatcher`, `Sdk`, error hooks, and the `Lifecycle` whose
`flush` callback is `() => dispatcher.drainForShutdown()` and whose `stopProcessing` callback is
`() => batcher.stop()`. The exact insertion points are given in Slice 5.

## Spec-vs-code reconciliation (read before writing any code)

The Phase 6 spec and the issue were drafted against the **OTel JS SDK v1.x** API and a
`Dispatcher.export(envelope)` method that **does not exist**. Five concrete divergences are
resolved here, in the phase-5 precedent of an explicit reconciliation note (the
`getActiveSpan` vs `getSpanContext` note in `phase-5/plans/issue-01`). Do **not** copy the spec's
`Code Style` snippets verbatim — they will not compile. Flag each at doc-sync time; do not change
`ARCHITECTURE.md`/the spec inside this issue.

### R1. `OtelSpanExporter` enqueues per-span; it does **not** call `Dispatcher.export(envelope)`

**The spec snippet calls `this.dispatcher.export(envelope).then(...)`. `Dispatcher` has no
`export` method.** Its only inbound seam is `enqueue(event: TelemetryEvent): void` (sync, void),
the exact seam `Sdk.emit` already uses for logs and errors.

ARCHITECTURE §11–12 are decisive: "all four signals share **one queue, one retry policy, one
circuit breaker, and one endpoint**." A new `Dispatcher.export(envelope)` that builds an envelope
and ships it would **bypass** `EventQueue → Batcher → CircuitBreaker → RetryPolicy` — violating
that principle. The architecturally consistent path is therefore: `export()` loops the batch,
calls `this.dispatcher.enqueue(spanRecord)` once per span, and the **`Dispatcher` builds the
`Envelope` itself** in `drainBatch` (it already does — `sentAt`, `sdk`, `events`).

Consequences this plan absorbs:

- `OtelSpanExporter` builds **no** `Envelope`. The spec's `Object.freeze({ sentAt, sdk, events })`
  block is dropped.
- `export()` is **synchronous**: loop `enqueue`, then `resultCallback({ code: SUCCESS })`. There is
  no promise to `.then`/reject on.
- Do **not** add a `Dispatcher.export` method to satisfy the snippet — it is outside Issue 1's
  4-item scope and bypasses the shared queue. (The spec's "Ask first: changing `Dispatcher.export`
  signature" assumes a method that was never built; ignore it.)

### R2. The FAILED criterion is restated: `enqueue` throws, not "`Dispatcher.export` rejects"

Issue acceptance line 78/79 says `resultCallback({ code: FAILED })` fires "when `Dispatcher.export`
rejects." Under R1 there is no promise. Restated: **`export()` wraps its body in `try/catch`; on a
thrown exception it calls `resultCallback({ code: ExportResultCode.FAILED })`; otherwise
`resultCallback({ code: ExportResultCode.SUCCESS })`.** The FAILED test drives this with a fake
`Dispatcher` whose `enqueue` **throws** (not a rejected promise). This is the literal realization
of the boundary "`OtelSpanExporter.export()` must never throw into OTel."

### R3. OTel SDK is **v2.x** — `resourceFromAttributes`, not `new Resource()`; `spanProcessors` ctor arg, not `addSpanProcessor`

`@opentelemetry/context-async-hooks@2.8.0` is already installed, so the four new packages resolve
to **v2.8.0** (semantic-conventions to 1.41.x). Verified against the installed v2 packages:

- **`@opentelemetry/resources` v2 has no `Resource` class and no `new Resource({...})`.** Exports
  are `resourceFromAttributes`, `defaultResource`, `emptyResource`, … The bridge uses
  **`resourceFromAttributes({ ... })`**.
- **`NodeTracerProvider` v2 has no `addSpanProcessor()`** — its prototype is `{ constructor,
  register }` only. Span processors are passed via the **constructor** `spanProcessors: [...]`.
- The spec snippet's `new Resource(...)` + `this.provider.addSpanProcessor(...)` **will not
  compile**. Use the v2 forms below.

### R4. `attributes: span.attributes` needs **no cast**

The spec snippet writes `span.attributes as Attributes`. `Attributes = Record<string, unknown>`,
and OTel's `span.attributes` is `Attributes`(OTel) ≈ `Record<string, AttributeValue | undefined>`,
whose values are assignable to `unknown`. So **`attributes: span.attributes`** typechecks directly.
The `as` is both forbidden (CLAUDE.md) and unnecessary — drop it.

### R5. Scope trims vs. the spec snippet: **no instrumentations, no propagator** in Issue 1

The spec's `TracingBridge.setup()` snippet also calls `registerInstrumentations([Http, Express])`
and `propagation.setGlobalPropagator(CompositePropagator)`, and lists
`@opentelemetry/instrumentation-http` / `-express`. Those are **Issue 2** ("no instrumentations yet
— Issue 2"). The issue's dependency list is exactly the four packages below, and its item-3
`setup()` enumeration is **resource + sampler + provider + `BatchSpanProcessor` + `register()`** —
no propagator. This plan implements exactly that enumeration. (The W3C-propagation success
criterion is exercised by the Issue-2 E2E, not here.) The `clock` constructor param is kept for the
prescribed signature but is **unused under R1** — see Decision 4.

## Key design decisions

### 1. `SpanRecord` extends `TelemetryEvent`; `SpanStatus` is colocated in the same file

`SpanRecord` is a genuinely new `TelemetryEvent` subtype, mirroring `LogRecord` /`ErrorEvent`
(one model per file). `SpanStatus` (`{ code: number; message?: string }`) is the value object
of a span's status and lives **in the same file** — the issue and spec both colocate it, and it
has no independent consumer. `timestamp` maps to `startTime` (pipeline compatibility);
`context.traceId`/`context.spanId` are always populated because a real span always has valid IDs.

`attributes: Attributes` is imported from **`src/types/attributes.ts`** (not `src/model/` — that
path does not exist).

### 2. `Kind` union extended with `'span'`

`telemetry-event.ts` already has `'trace'` in the union, but the spec/issue mandate the literal
**`'span'`** as the `SpanRecord.kind` discriminant (`'trace'` is reserved for a future signal
shape). Add `'span'` to the union so `SpanRecord extends TelemetryEvent` with `kind: 'span'`
compiles. Leave `'trace'`/`'metric'` untouched.

### 3. `OtelSpanExporter` enqueues per record; `export()` never throws

Per R1/R2. `export()` maps each `ReadableSpan` to a frozen `SpanRecord` via a private
`toSpanRecord`, calls `this.dispatcher.enqueue(record)` per record, then
`resultCallback({ code: ExportResultCode.SUCCESS })`; the whole body is wrapped in `try/catch`
that calls `resultCallback({ code: ExportResultCode.FAILED })`. `shutdown()` returns
`Promise.resolve()` (the provider owns lifecycle). `hrTimeToMs` is a **private module-level
function** `([seconds, nanoseconds]: HrTime) => seconds * 1000 + nanoseconds / 1_000_000`.

### 3a. Test doubles are **real objects, zero `as`** — the house pattern

CLAUDE.md forbids `as` with no test exemption, and the existing suite proves it is avoidable:
`tests/delivery/dispatcher.test.ts` builds a **real `Dispatcher`** from real collaborators
(`EventQueue`, `Compressor`, `InMemoryExporter`, `FakeClock`, `sdkMeta`, `RetryPolicy`,
`CircuitBreaker`, `testDiagnostics()`) — never `as unknown as Dispatcher`. Adopt it:

- **Faking `enqueue`:** construct a real `Dispatcher` (centralize in a
  `tests/support/recording-dispatcher.ts` helper returning `{ dispatcher, enqueued }`), then
  `jest.spyOn(dispatcher, 'enqueue').mockImplementation((e) => { enqueued.push(e); })` for the
  capture tests and `.mockImplementation(() => { throw new Error('boom'); })` for the FAILED test.
  `spyOn` is fully typed against the real method signature — **no `as`**.
- **`makeSpan` factory:** to pass `ReadableSpan[]` into `export()` without a cast, the factory must
  return a value that satisfies the **full `ReadableSpan` interface** (a `Partial<ReadableSpan>`
  will not assign to the parameter). Commit to a fully-typed `tests/support/make-readable-span.ts`
  factory: a typed object literal annotated `: ReadableSpan` populating every required member
  (`name`, `kind`, `spanContext()`, `startTime`, `endTime`, `status`, `attributes`, `links`,
  `events`, `duration`, `ended`, `resource`, `instrumentationScope`/`instrumentationLibrary`,
  `droppedAttributesCount`, `droppedEventsCount`, `droppedLinksCount`, `parentSpanContext`/
  `parentSpanId`), with the few fields the exporter reads taken from an `overrides` param. Verbose
  but rule-clean. (Match the exact member set to the installed v2 `ReadableSpan` `.d.ts` at
  implementation time — v2 renamed `instrumentationLibrary → instrumentationScope` and may expose
  `parentSpanContext` instead of `parentSpanId`; the factory and `toSpanRecord` must agree on
  whichever the installed types expose.)

> **`parentSpanId` caveat for `toSpanRecord`.** v2 `ReadableSpan` may expose the parent as
> `parentSpanContext?: SpanContext` rather than the v1 `parentSpanId?: string`. Confirm against the
> installed `.d.ts`; if it is `parentSpanContext`, read `span.parentSpanContext?.spanId` in
> `toSpanRecord` (still no cast). The `SpanRecord.parentSpanId: string` field is unchanged.

### 4. `clock` is kept in the constructor but documented as unused

The issue/spec/Issue-2 E2E all assume `OtelSpanExporter(dispatcher, config, clock)`. Under R1 the
exporter no longer stamps `envelope.sentAt` (the `Dispatcher` does), so `clock` has no live
consumer. It is kept as `private readonly clock: Clock` to honor the prescribed signature — a
parameter property with no reference still compiles clean (`noUnusedParameters` is not set, and TS
does not flag unused parameter properties). This is the phase-5 precedent (`Randomness.bytes`
declared before its first consumer). Documented so the next reader does not treat it as a missing
wire-up.

### 5. `TracingBridge` owns the `NodeTracerProvider` lifecycle; v2 construction

`setup(): void` (per R3/R5):

1. `ratio = config.sampling?.traces ?? 1.0`.
2. `resource = resourceFromAttributes({ [SEMRESATTRS_SERVICE_NAME]: config.service,
   [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: config.environment, ...(config.release !== undefined &&
   { [SEMRESATTRS_SERVICE_VERSION]: config.release }) })`.
3. `this.provider = new NodeTracerProvider({ resource, sampler: new
   TraceIdRatioBasedSampler(ratio), spanProcessors: [new BatchSpanProcessor(new
   OtelSpanExporter(this.dispatcher, this.config, this.clock))] })`.
4. `this.provider.register()`.

No `addSpanProcessor`, no `registerInstrumentations`, no propagator (Issue 2). `teardown():
Promise<void>` returns `this.provider?.shutdown() ?? Promise.resolve()`. `provider` is a private
`NodeTracerProvider | undefined` field, set in `setup()`.

### 6. Sampling default `1.0`; `0.0` exports nothing

`TraceIdRatioBasedSampler(0)` drops every span (no `onStart`/`onEnd` → no `OtelSpanExporter.export`
call), `(1.0)` samples all. The `sampling?: { traces?: number }` config addition (Slice 1) feeds
the ratio. `sampling` is **optional and omitted** (conditional spread in `resolveConfig`) so
configs that don't set it keep the minimal frozen shape — mirrors the Phase 5 `release` handling.

### 7. Teardown wiring runs **before** the drain — chained into the `flush` callback

`provider.shutdown()` flushes the `BatchSpanProcessor`, which calls `OtelSpanExporter.export` →
`dispatcher.enqueue`. The queued spans only ship when `dispatcher.drainForShutdown()` runs. So the
Lifecycle `flush` callback must be `async () => { await tracingBridge.teardown(); await
dispatcher.drainForShutdown(); }` — teardown **then** drain. Registering teardown in the
`stopProcessing` lambda (where `batcher.stop()` lives) would run it *after* the drain, so spans
would enqueue after the queue was already drained and never ship. Order is load-bearing.

### 8. `ExportResultCode` / `ExportResult` imported from `@opentelemetry/core`

These live in `@opentelemetry/core` (verified: `ExportResultCode.SUCCESS = 0`, `.FAILED = 1`).
`core` arrives transitively via `sdk-trace-base`, but importing across a transitive package is
fragile — add `@opentelemetry/core` to `dependencies` explicitly (it is already pinned to the OTel
core line by the other v2 packages, so no version drift).

## Exact typed shapes (final)

### `package.json` (MODIFIED — five OTel packages added, installed)

```jsonc
"dependencies": {
  "@opentelemetry/api": "^1.9.1",
  "@opentelemetry/context-async-hooks": "^2.8.0",
  "@opentelemetry/core": "^2.8.0",
  "@opentelemetry/resources": "^2.8.0",
  "@opentelemetry/sdk-trace-base": "^2.8.0",
  "@opentelemetry/sdk-trace-node": "^2.8.0",
  "@opentelemetry/semantic-conventions": "^1.41.0"
}
```

Installed via `npm install @opentelemetry/sdk-trace-node @opentelemetry/sdk-trace-base
@opentelemetry/resources @opentelemetry/semantic-conventions @opentelemetry/core`. (The issue
lists four packages; `@opentelemetry/core` is the fifth, required for `ExportResultCode` per
Decision 8. No `instrumentation-http`/`-express` — Issue 2.)

### `src/model/telemetry-event.ts` (MODIFIED — one literal added to `Kind`)

```ts
import { EventContext } from './event-context';

export type Kind = 'log' | 'error' | 'trace' | 'span' | 'metric';

export interface TelemetryEvent {
  kind: Kind;
  timestamp: number;
  context: EventContext;
}
```

### `src/model/span-record.ts` (NEW)

```ts
import { Attributes } from '../types/attributes';
import { TelemetryEvent } from './telemetry-event';

export interface SpanStatus {
  code: number;
  message?: string;
}

export interface SpanRecord extends TelemetryEvent {
  kind: 'span';
  name: string;
  parentSpanId?: string;
  startTime: number;
  endTime: number;
  duration: number;
  status: SpanStatus;
  attributes: Attributes;
}
```

### `src/config/options.ts` (MODIFIED — add `sampling`)

```ts
import { TransportOptions } from './transport-options';

export interface SdkOptions {
  dsn: string;
  service?: string;
  environment?: string;
  release?: string;
  enabled?: boolean;
  debug?: boolean;
  transport?: TransportOptions;
  sampling?: { traces?: number };
}
```

### `src/config/config.ts` (MODIFIED — add `sampling`)

```ts
import { Dsn } from './dsn';
import { TransportConfig } from './transport-config';

export interface SdkConfig {
  dsn: Dsn;
  service: string;
  environment: string;
  release?: string;
  enabled: boolean;
  debug: boolean;
  transport: TransportConfig;
  sampling?: { traces?: number };
}
```

### `src/config/resolve-config.ts` (MODIFIED — one conditional-spread line)

Add immediately after the `release` spread, inside the `config` object literal:

```ts
    ...(options.sampling !== undefined && { sampling: options.sampling }),
```

`sampling` is omitted from the frozen config when the caller does not supply it (matches the
`release` treatment, keeps the minimal frozen shape).

### `src/tracing/otel-span-exporter.ts` (NEW)

```ts
import { HrTime } from '@opentelemetry/api';
import { ExportResult, ExportResultCode } from '@opentelemetry/core';
import { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-base';
import { SdkConfig } from '../config/config';
import { Clock } from '../foundation/clock';
import { Dispatcher } from '../delivery/dispatcher';
import { EventContext } from '../model/event-context';
import { SpanRecord } from '../model/span-record';

export class OtelSpanExporter implements SpanExporter {
  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig,
    private readonly clock: Clock
  ) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    try {
      for (const span of spans) {
        this.dispatcher.enqueue(this.toSpanRecord(span));
      }
      resultCallback({ code: ExportResultCode.SUCCESS });
    } catch {
      resultCallback({ code: ExportResultCode.FAILED });
    }
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }

  private toSpanRecord(span: ReadableSpan): SpanRecord {
    const { traceId, spanId } = span.spanContext();
    const startTime = hrTimeToMs(span.startTime);
    const endTime = hrTimeToMs(span.endTime);
    const context: EventContext = Object.freeze({
      service: this.config.service,
      environment: this.config.environment,
      traceId,
      spanId,
      ...(this.config.release !== undefined && { release: this.config.release }),
    });
    const status: SpanStatus = Object.freeze({
      code: span.status.code,
      ...(span.status.message !== undefined && { message: span.status.message }),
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
      status,
      attributes: span.attributes,
    });
  }
}

function hrTimeToMs([seconds, nanoseconds]: HrTime): number {
  return seconds * 1000 + nanoseconds / 1_000_000;
}
```

> `SpanStatus` is imported from `'../model/span-record'` alongside `SpanRecord`. `clock` is
> declared per Decision 4 (no live consumer). `attributes: span.attributes` needs no cast (R4).
> `ExportResultCode.SUCCESS` is returned on the happy path (R2). `hrTimeToMs` uses the OTel
> `HrTime` type (`[number, number]`) — no `[number, number]` literal needed.

### `src/tracing/tracing-bridge.ts` (NEW)

```ts
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import {
  SEMRESATTRS_DEPLOYMENT_ENVIRONMENT,
  SEMRESATTRS_SERVICE_NAME,
  SEMRESATTRS_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';
import { SdkConfig } from '../config/config';
import { Clock } from '../foundation/clock';
import { Dispatcher } from '../delivery/dispatcher';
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
    const resource = resourceFromAttributes({
      [SEMRESATTRS_SERVICE_NAME]: this.config.service,
      [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: this.config.environment,
      ...(this.config.release !== undefined && {
        [SEMRESATTRS_SERVICE_VERSION]: this.config.release,
      }),
    });
    this.provider = new NodeTracerProvider({
      resource,
      sampler: new TraceIdRatioBasedSampler(ratio),
      spanProcessors: [
        new BatchSpanProcessor(new OtelSpanExporter(this.dispatcher, this.config, this.clock)),
      ],
    });
    this.provider.register();
  }

  teardown(): Promise<void> {
    return this.provider?.shutdown() ?? Promise.resolve();
  }
}
```

> `resourceFromAttributes` + `spanProcessors` ctor arg are the **v2** forms (R3). No
> `addSpanProcessor`, no `registerInstrumentations`, no propagator (R5). `SEMRESATTRS_*` are the
> deprecated-but-present v1.x semantic-convention aliases the issue names explicitly; they still
> export in semantic-conventions 1.41. (Doc-sync note: the stable v2 keys are
> `ATTR_SERVICE_NAME` / `ATTR_SERVICE_VERSION` / `ATTR_DEPLOYMENT_ENVIRONMENT_NAME`; switching is a
> future cleanup, out of Issue 1 scope.)

### `src/sdk.ts` (MODIFIED — import + construct + `setup()` + teardown wiring)

Add to the import block:

```ts
import { TracingBridge } from './tracing/tracing-bridge';
```

Construct and `setup()` **after** the ALS context manager is registered and **before** the first
source installs (so a real provider exists before any later code looks for one). Concretely,
between `otelContext.setGlobalContextManager(...)` (current line 206) and `const consoleSource =
...` (current line 207):

```ts
  otelContext.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  const tracingBridge = new TracingBridge(dispatcher, config, clock);
  tracingBridge.setup();
  const consoleSource = new ConsoleSource(...);
```

Register teardown in the `Lifecycle` `flush` callback (current line 241,
`() => dispatcher.drainForShutdown()`), chained **teardown-then-drain** per Decision 7:

```ts
  const lifecycle = new Lifecycle(
    ['SIGTERM', 'SIGINT'],
    registrar,
    async () => {
      await tracingBridge.teardown();
      await dispatcher.drainForShutdown();
    },
    shutdownTimeoutMs,
    ...
  );
```

> Do **not** put `tracingBridge.teardown()` in the `stopProcessing` lambda — it runs after the
> drain (Decision 7). `clock` and `dispatcher` are already in scope at the insertion point.

## TDD sequence (vertical slices: one test → minimal code → green → refactor)

Slices are ordered so each is independently green before the next, no throwaway code. Slices 1–2
are driven by the **compilation gate** (`npm run typecheck`) plus a small behavior assertion;
Slices 3–4 have genuine runtime behavior. New tests land under `tests/tracing/` (auto-discovered
by `testMatch: ['**/*.test.ts']`).

---

### Slice 0 — install the five OTel dependencies (precondition for every later slice)

Not a test. `src/tracing/*.ts` and `src/sdk.ts` import from `@opentelemetry/{resources,
sdk-trace-base,sdk-trace-node,semantic-conventions,core}`; `tsc` and ts-jest cannot resolve them
until they are physically present.

**Run:**

```
npm install @opentelemetry/sdk-trace-node @opentelemetry/sdk-trace-base \
  @opentelemetry/resources @opentelemetry/semantic-conventions @opentelemetry/core
```

Confirm `package.json` `dependencies` now lists all five and the `node_modules/@opentelemetry/*`
dirs exist. They resolve to **v2.8.0** (semantic-conventions 1.41.x) to match the installed
`context-async-hooks@2.8.0`. Do not add `instrumentation-*` (Issue 2).

---

### Slice 1 — `SpanRecord` model + `Kind` union + `sampling` config

**RED.** Add `tests/model/span-record.test.ts`:

```ts
import { SpanRecord } from '../../src/model/span-record';
import { resolveConfig } from '../../src/config/resolve-config';

describe('SpanRecord', () => {
  it('is a TelemetryEvent with kind "span" and the span fields', () => {
    const record: SpanRecord = {
      kind: 'span',
      timestamp: 1000,
      context: { service: 'checkout', environment: 'test', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) },
      name: 'GET /',
      parentSpanId: 'c'.repeat(16),
      startTime: 1000,
      endTime: 1005,
      duration: 5,
      status: { code: 1, message: 'ok' },
      attributes: { 'http.method': 'GET' },
    };

    expect(record.kind).toBe('span');
    expect(record.duration).toBe(5);
    expect(record.status.code).toBe(1);
  });

  it('is valid without the optional parentSpanId / status.message', () => {
    const record: SpanRecord = {
      kind: 'span',
      timestamp: 1000,
      context: { service: 'checkout', environment: 'test', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) },
      name: 'span',
      startTime: 1000,
      endTime: 1000,
      duration: 0,
      status: { code: 0 },
      attributes: {},
    };

    expect(record.parentSpanId).toBeUndefined();
    expect(record.status.message).toBeUndefined();
  });
});

describe('resolveConfig sampling', () => {
  it('passes sampling.traces through when present', () => {
    expect(resolveConfig({ dsn: 'https://k@i.io/1', sampling: { traces: 0.25 } }).sampling).toEqual({ traces: 0.25 });
  });

  it('omits sampling when the caller does not supply it', () => {
    expect('sampling' in resolveConfig({ dsn: 'https://k@i.io/1' })).toBe(false);
  });
});
```

> `'https://k@i.io/1'` is the valid DSN literal reused from the existing config tests.

Run `npx jest tests/model/span-record.test.ts` → **fails to compile**: `span-record.ts` does not
exist; `'span'` is not in `Kind`; `sampling` is not on `SdkOptions`/`SdkConfig`.

**GREEN.** Add `'span'` to `Kind` in `src/model/telemetry-event.ts`. Create
`src/model/span-record.ts` with `SpanStatus` + `SpanRecord` (final shapes above). Add
`sampling?: { traces?: number }` to `src/config/options.ts` and `src/config/config.ts`. Add the
conditional-spread `sampling` line to `resolveConfig`. Re-run → all four **pass** (the second
`it` of each `describe` is the "optional / omitted" guarantee).

**REFACTOR.** None.

---

### Slice 2 — `OtelSpanExporter` translates spans and never throws

**RED.** Add `tests/tracing/otel-span-exporter.test.ts`. Build a synthetic `ReadableSpan` via a
small local factory (only the fields `toSpanRecord` reads) and a fake `Dispatcher` capturing
`enqueue` calls:

```ts
import { ExportResultCode } from '@opentelemetry/core';
import { OtelSpanExporter } from '../../src/tracing/otel-span-exporter';
import { SpanRecord } from '../../src/model/span-record';
import { SdkConfig } from '../../src/config/config';
import { resolveConfig } from '../../src/config/resolve-config';
import { FakeClock } from '../support/fake-clock';
import { recordingDispatcher } from '../support/recording-dispatcher';  // real Dispatcher + jest.spyOn(enqueue)
import { makeReadableSpan } from '../support/make-readable-span';        // fully-typed ReadableSpan factory

const config: SdkConfig = resolveConfig({ dsn: 'https://k@i.io/1', service: 'checkout', environment: 'test' });

describe('OtelSpanExporter', () => {
  it('enqueues one SpanRecord per span with correct traceId/spanId/name/duration/status', () => {
    const { dispatcher, enqueued } = recordingDispatcher();   // spyOn(enqueue).mockImplementation(push)
    const callbacks: ExportResultCode[] = [];

    new OtelSpanExporter(dispatcher, config, new FakeClock(0)).export(
      [makeReadableSpan({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), name: 'GET /',
        startTime: [1, 500_000_000], endTime: [1, 505_000_000] })],
      (r) => callbacks.push(r.code)
    );

    expect(enqueued).toHaveLength(1);
    const span = enqueued[0] as SpanRecord;            // narrowing a captured TelemetryEvent in a test
    expect(span.context.traceId).toBe('a'.repeat(32));
    expect(span.context.spanId).toBe('b'.repeat(16));
    expect(span.kind).toBe('span');
    expect(span.duration).toBe(5);                     // (1.505s - 1.500s) = 5ms
    expect(span.status.code).toBe(0);
    expect(callbacks).toEqual([ExportResultCode.SUCCESS]);
  });

  it('converts HrTime [s, ns] to milliseconds', () => {
    const { dispatcher, enqueued } = recordingDispatcher();
    new OtelSpanExporter(dispatcher, config, new FakeClock(0)).export(
      [makeReadableSpan({ startTime: [1, 500_000_000], endTime: [2, 0] })],   // 1500ms → 2000ms
      () => undefined
    );
    const span = enqueued[0] as SpanRecord;
    expect(span.startTime).toBe(1500);
    expect(span.endTime).toBe(2000);
    expect(span.duration).toBe(500);
  });

  it('calls resultCallback FAILED when enqueue throws, and never rethrows', () => {
    const { dispatcher } = recordingDispatcher({ throwOnEnqueue: true });   // mockImplementation(() => throw)
    const callbacks: ExportResultCode[] = [];

    expect(() =>
      new OtelSpanExporter(dispatcher, config, new FakeClock(0)).export([makeReadableSpan()], (r) => callbacks.push(r.code))
    ).not.toThrow();
    expect(callbacks).toEqual([ExportResultCode.FAILED]);
  });

  it('shutdown resolves without enqueueing', async () => {
    const { dispatcher, enqueued } = recordingDispatcher();
    await new OtelSpanExporter(dispatcher, config, new FakeClock(0)).shutdown();
    expect(enqueued).toHaveLength(0);
  });
});
```

> **`recordingDispatcher` (`tests/support/recording-dispatcher.ts`) — zero `as`, the house
> pattern.** Per Decision 3a: construct a **real `Dispatcher`** exactly as `tests/delivery/
> dispatcher.test.ts` does (`EventQueue`, `Compressor`, `InMemoryExporter`, `FakeClock`, `sdkMeta`,
> `RetryPolicy`, `CircuitBreaker`, `testDiagnostics()`), then `jest.spyOn(dispatcher, 'enqueue')
> .mockImplementation((event) => { enqueued.push(event); })` — or `.mockImplementation(() => {
> throw new Error('boom'); })` when `throwOnEnqueue`. Return `{ dispatcher, enqueued }`. `spyOn` is
> typed against the real `enqueue(event: TelemetryEvent): void` signature — no cast. `enqueued` is
> `TelemetryEvent[]`; narrow to `SpanRecord` per assertion. **`makeReadableSpan`
> (`tests/support/make-readable-span.ts`)** returns a value annotated `: ReadableSpan` populating
> every required member (Decision 3a), with overrides for `traceId`/`spanId`/`name`/`startTime`/
> `endTime`/`status`/`attributes`/`parentSpanId`. No `as` on the span shape.

Run → **fails to compile**: `otel-span-exporter.ts` does not exist.

**GREEN.** Create `src/tracing/otel-span-exporter.ts` (final shape above). Re-run → all four
**pass**. Duration math: `[1,500_000_000]→1500ms`, `[1,505_000_000]→1505ms`, diff `5ms`.

**REFACTOR.** Extract nothing new — `hrTimeToMs` is already the single module-level helper.

---

### Slice 3 — `TracingBridge.setup()` registers a real provider; `teardown()` shuts it down

**RED.** Add `tests/tracing/tracing-bridge.test.ts`:

```ts
import { trace, ProxyTracerProvider } from '@opentelemetry/api';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { TracingBridge } from '../../src/tracing/tracing-bridge';
import { Dispatcher } from '../../src/delivery/dispatcher';
import { resolveConfig } from '../../src/config/resolve-config';
import { FakeClock } from '../support/fake-clock';

import { recordingDispatcher } from '../support/recording-dispatcher';

const config = resolveConfig({ dsn: 'https://k@i.io/1', service: 'checkout', environment: 'test' });

describe('TracingBridge', () => {
  afterEach(async () => {
    trace.disable();                       // reset the global provider between cases
  });

  it('registers a non-noop TracerProvider after setup()', () => {
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config, new FakeClock(0));
    bridge.setup();

    const provider = trace.getTracerProvider();
    // unwrap ProxyTracerProvider → delegate is a NodeTracerProvider, not the noop
    const delegate = provider instanceof ProxyTracerProvider ? provider.getDelegate() : provider;
    expect(delegate).toBeInstanceOf(NodeTracerProvider);
  });

  it('teardown() shuts the provider down (resolves) and is safe before setup()', async () => {
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config, new FakeClock(0));
    await expect(bridge.teardown()).resolves.toBeUndefined();   // before setup: no-op resolve
    bridge.setup();
    await expect(bridge.teardown()).resolves.toBeUndefined();   // after setup: provider.shutdown()
  });
});
```

> `trace.getTracerProvider()` returns a `ProxyTracerProvider` after `register()`; unwrap with
> `getDelegate()` and assert `instanceof NodeTracerProvider` (this satisfies issue criterion "no
> longer the default noop provider"). `trace.disable()` in `afterEach` resets the global so cases
> don't leak. Confirm the exact unwrap API at implementation time; the assertion intent — "the
> active provider is the real `NodeTracerProvider`, not the noop" — is what the criterion requires.

Run → **fails to compile**: `tracing-bridge.ts` does not exist.

**GREEN.** Create `src/tracing/tracing-bridge.ts` (final shape above — `resourceFromAttributes`,
`spanProcessors` ctor arg, `register()`, `teardown` → `provider?.shutdown() ?? resolve`). Re-run →
both **pass**.

**REFACTOR.** None.

---

### Slice 4 — sampling ratio drives exported span count (`0.0` → none, `1.0` → one)

This is issue criterion / success-criterion 8. Drives a real provider end-to-end through a
`SimpleSpanProcessor`-equivalent path by **forcing a flush** so the assertion is deterministic
(no real timers). Because `BatchSpanProcessor` batches, the test calls `provider.forceFlush()`
after creating a span — or asserts via the recording dispatcher after `await bridge.teardown()`
(which flushes the processor).

**RED.** Add to `tests/tracing/tracing-bridge.test.ts`:

```ts
import { SpanRecord } from '../../src/model/span-record';

describe('TracingBridge sampling', () => {
  afterEach(async () => { trace.disable(); });

  async function exportedSpanCount(ratio: number): Promise<number> {
    const { dispatcher, enqueued } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, resolveConfig({ dsn: 'https://k@i.io/1', service: 's', environment: 't', sampling: { traces: ratio } }), new FakeClock(0));
    bridge.setup();

    const span = trace.getTracer('test').startSpan('op');
    span.end();
    await bridge.teardown();             // flushes BatchSpanProcessor → OtelSpanExporter.export → enqueue
    return enqueued.length;
  }

  it('exports zero spans at ratio 0.0', async () => {
    expect(await exportedSpanCount(0)).toBe(0);
  });

  it('exports the span at ratio 1.0', async () => {
    expect(await exportedSpanCount(1)).toBe(1);
  });
});
```

> Determinism: no real network, no real flush timer — `bridge.teardown()` (`provider.shutdown()`)
> flushes the `BatchSpanProcessor` synchronously-awaitable. At ratio `0`,
> `TraceIdRatioBasedSampler(0)` records the span as not-sampled, so `onEnd`/`export` never fire →
> `enqueued.length === 0`. If `forceFlush` proves more reliable than `teardown` for the flush in
> practice, use `await provider.forceFlush()` then `await bridge.teardown()`; the assertion is the
> contract.

Run before the sampling wiring is correct → may fail (e.g. ratio not threaded). With Slice 1's
`sampling` config + Slice 3's `TraceIdRatioBasedSampler(ratio)` already in place, this should pass
once the flush mechanism is right.

**GREEN.** No new production code beyond Slices 1+3 (the sampler already reads
`config.sampling?.traces ?? 1.0`). Adjust the flush call until both cases are deterministic.

**REFACTOR.** None.

---

### Slice 5 — `createSdk` constructs `TracingBridge`, calls `setup()`, wires teardown before drain

**RED.** Add `tests/tracing/createsdk-tracing.test.ts`:

```ts
import { trace, ProxyTracerProvider } from '@opentelemetry/api';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { createSdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';   // or the existing test exporter
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
// + the existing fake process-port doubles (signals/processErrors/processExit/diagnostics)
//   copied from tests/integration/*.test.ts so createSdk runs hermetically.

describe('createSdk tracing wiring', () => {
  it('sets up a real TracerProvider during createSdk', async () => {
    const sdk = createSdk(resolveConfig({ dsn: 'https://k@i.io/1', service: 's', environment: 't' }), {
      clock: new FakeClock(0),
      exporter: new InMemoryExporter(),
      randomness: new FixedRandomness(1),
      // signals / processErrors / processExit / diagnostics: the no-op test doubles
    });

    const provider = trace.getTracerProvider();
    const delegate = provider instanceof ProxyTracerProvider ? provider.getDelegate() : provider;
    expect(delegate).toBeInstanceOf(NodeTracerProvider);

    await sdk.shutdown();           // exercises teardown-then-drain without throwing
  });
});
```

> **Drive `createSdk` hermetically** — it patches `console.*`/`process.stdout.write` and registers
> signal listeners; inject the exact `tests/support` dependency bag used by `tests/integration/*`
> and by the Phase 5 `context-accessor.test.ts` registration slice. `await sdk.shutdown()` runs the
> Lifecycle `flush` callback (`teardown()` → `drainForShutdown()`), proving the wiring resolves
> without throwing. The provider assertion proves `setup()` ran inside `createSdk`.

Run → **fails to compile**: `createSdk` does not yet import/construct `TracingBridge`.

**GREEN.** Edit `src/sdk.ts`: import `TracingBridge`; construct + `setup()` between the ALS
registration and the first source install; change the `Lifecycle` `flush` callback to the
`async () => { await tracingBridge.teardown(); await dispatcher.drainForShutdown(); }` form
(Decision 7). Re-run → **passes**.

**REFACTOR.** None.

---

### Slice 6 — Regression gate: the whole pre-existing suite stays green

Not a new test. The `Kind`-union widening, the two config additions, the `resolve-config` spread,
and the `sdk.ts` wiring must not perturb any Phase 1–5 test.

**Verify:** `npm run typecheck`, then `npm run build`, then `npm test`. All pass with **zero edits
to any pre-existing test file**. In particular: widening `Kind` with `'span'` is additive —
**verified** no exhaustive `switch`/`case` over `Kind` exists in `src/` (`grep -rn "switch" src/ |
grep -i kind` and `grep -rn "case '"` for the literals both empty), so no consumer breaks;
`sampling?` is optional everywhere; the `Lifecycle` `flush` callback
change keeps the same `() => Promise<void>` shape. If any pre-existing file required editing to
compile, a field was added required instead of optional, or `Kind` was changed non-additively —
fix the optionality, do not edit consumers.

## File list

### New files

| Path | Contents |
|---|---|
| `src/model/span-record.ts` | `SpanStatus` + `SpanRecord extends TelemetryEvent` (`kind: 'span'`) |
| `src/tracing/otel-span-exporter.ts` | `OtelSpanExporter implements SpanExporter` — enqueues per span; never throws |
| `src/tracing/tracing-bridge.ts` | `TracingBridge` — v2 `NodeTracerProvider` lifecycle (`setup`/`teardown`) |
| `tests/model/span-record.test.ts` | Slice 1: `SpanRecord` shape + `Kind` `'span'` + `sampling` passthrough/omit |
| `tests/tracing/otel-span-exporter.test.ts` | Slice 2: translation, hrTime→ms, FAILED-on-throw, shutdown no-op |
| `tests/tracing/tracing-bridge.test.ts` | Slices 3+4: real provider after `setup`; `teardown`; sampling 0/1 |
| `tests/tracing/createsdk-tracing.test.ts` | Slice 5: `createSdk` sets up provider; shutdown wiring resolves |
| `tests/support/recording-dispatcher.ts` | Real `Dispatcher` + `jest.spyOn(enqueue)` → `{ dispatcher, enqueued }` (zero `as`) |
| `tests/support/make-readable-span.ts` | Fully-typed `ReadableSpan` factory with overrides (zero `as`) |

### Modified files

| Path | Change |
|---|---|
| `package.json` | Add `dependencies`: `@opentelemetry/{sdk-trace-node,sdk-trace-base,resources,semantic-conventions,core}` (via `npm install`) |
| `src/model/telemetry-event.ts` | Add `'span'` to the `Kind` union |
| `src/config/options.ts` | Add `sampling?: { traces?: number }` to `SdkOptions` |
| `src/config/config.ts` | Add `sampling?: { traces?: number }` to `SdkConfig` |
| `src/config/resolve-config.ts` | Conditional-spread `sampling` through when present |
| `src/sdk.ts` | Import + construct `TracingBridge`; `setup()` after ALS reg / before sources; teardown-then-drain in `Lifecycle` `flush` |

### Untouched (explicitly verified, not edited)

- `src/tracing/context-accessor.ts` — Phase 5; already reads real spans, no change.
- `src/delivery/dispatcher.ts` — no `export` method added (R1); the exporter uses `enqueue`.
- `src/model/envelope.ts` — `Dispatcher` still builds the `Envelope`; the exporter builds none.
- No `instrumentation-http` / `instrumentation-express` / propagator (Issue 2).

## Acceptance gate

Run, in order; all pass with no edits to any pre-existing file:

```
npm install @opentelemetry/sdk-trace-node @opentelemetry/sdk-trace-base \
  @opentelemetry/resources @opentelemetry/semantic-conventions @opentelemetry/core   # Slice 0
npm run typecheck      # tsc --noEmit over src+tests — clean: v2 OTel imports resolve, no any/as
npm run build          # tsup → dist/ (ESM + CJS + .d.ts) — clean; index surface unchanged
npm test               # jest — full suite green (Phase 1–5 regression + new slices)
```

Targeted runs while developing:

```
npx jest tests/model/span-record.test.ts            # slice 1
npx jest tests/tracing/otel-span-exporter.test.ts   # slice 2
npx jest tests/tracing/tracing-bridge.test.ts       # slices 3+4
npx jest tests/tracing/createsdk-tracing.test.ts    # slice 5
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| Four (here five) OTel packages in `dependencies` | Slice 0 + `package.json` shape; `typecheck`/`build` resolve imports |
| `SdkConfig`/`SdkOptions` have `sampling?: { traces?: number }`; `resolveConfig` passes it through | Slice 1 |
| `Kind` includes `'span'`; `SpanRecord` compiles as a `TelemetryEvent` | Slice 1 |
| `OtelSpanExporter.export()` translates `ReadableSpan[]` with correct `traceId`/`spanId`/`name`/`duration`/`status` | Slice 2 (enqueue-per-span assertions, R1) |
| `hrTimeToMs` converts `[s, ns]` → ms correctly | Slice 2 |
| `OtelSpanExporter.export()` calls `resultCallback({ code: FAILED })` on error | Slice 2 (R2 — fake `enqueue` throws) |
| After `setup()`, provider is no longer the default noop | Slices 3 + 5 (`NodeTracerProvider` via `ProxyTracerProvider.getDelegate()`) |
| `TracingBridge.teardown()` calls `provider.shutdown()` (`Promise<void>`) | Slice 3 |
| Sampling `0.0` → none; `1.0` → one | Slice 4 |
| `npm run build` and `npm run typecheck` clean | Acceptance gate |
| All Phase 1–5 tests pass unchanged | Slice 6 + `npm test` |
| Strongly typed (no `any`/`as`), no comments, one thing per file | All `src/` + test files reviewed against CLAUDE.md; doubles use real `Dispatcher` + `jest.spyOn` + a fully-typed `ReadableSpan` factory (Decision 3a) — zero `as` |

## Review Order

Read the change top-to-bottom (deps → model → config → adapter → bridge → composition root → tests):

1. `package.json` — the five OTel `dependencies` everything else imports
2. `src/model/telemetry-event.ts` — `Kind` gains `'span'`
3. `src/model/span-record.ts` — `SpanStatus` + `SpanRecord`
4. `src/config/options.ts` — `SdkOptions` gains `sampling?`
5. `src/config/config.ts` — `SdkConfig` gains `sampling?`
6. `src/config/resolve-config.ts` — conditional-spread `sampling` passthrough
7. `src/tracing/otel-span-exporter.ts` — `OtelSpanExporter` enqueues per span; never throws
8. `src/tracing/tracing-bridge.ts` — `TracingBridge` v2 provider lifecycle
9. `src/sdk.ts` — `createSdk` constructs + `setup()`s the bridge; teardown-then-drain wiring
10. `tests/model/span-record.test.ts` — SpanRecord shape + Kind + sampling config
11. `tests/tracing/otel-span-exporter.test.ts` — translation, hrTime, FAILED, shutdown
12. `tests/tracing/tracing-bridge.test.ts` — real provider + teardown + sampling 0/1
13. `tests/tracing/createsdk-tracing.test.ts` — createSdk wiring resolves
