# Plan: Issue 2 — Auto-instrumentation + W3C propagation + E2E span tree

> Slice of [`../specs/phase-6-traces.md`](../specs/phase-6-traces.md).
> Issue: [`../issues/02-auto-instrumentation-e2e.md`](../issues/02-auto-instrumentation-e2e.md).
> Contract: [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §12 (OTel integration), §9
> (capture / integrations), §14 (flows). Zero-tolerance rules:
> [`../../../../CLAUDE.md`](../../../../CLAUDE.md). Builds on Issue 1 (`SpanRecord`,
> `OtelSpanExporter`, `TracingBridge`, `createSdk` wiring — committed `3fa197f`).

## Context

Issue 1 shipped the tracing core: `TracingBridge.setup()` registers a real
`NodeTracerProvider` (v2 API) with a `BatchSpanProcessor(OtelSpanExporter)` that enqueues
`SpanRecord`s into the shared `Dispatcher`; `createSdk` calls `setup()` after the ALS context
manager and teardown-then-drain on shutdown. What is missing: **no spans are produced yet** —
nothing instruments `http`/`express`, so `trace.getActiveSpan()` is empty during a request and
`ContextAccessor` reads nothing real.

Issue 2 turns the provider on: registers HTTP + Express auto-instrumentation so a request
auto-creates a span tree, and proves end-to-end that a log emitted inside a request shares the
span's `traceId`. It also **removes the Phase-5 synthetic span context** that
`ExpressIntegration.middleware()` and `PentastackInterceptor` set — that mechanism now actively
breaks correlation (see R1) and the ROADMAP Phase-6 "Done when" explicitly retires it: *"The
`ContextAccessor` from Phase 5 now reads real spans from `TracingBridge` instead of synthetic
ones from `ExpressIntegration`."*

Codebase slice Issue 2 builds on / changes:

```
src/
  tracing/
    tracing-bridge.ts          # + registerInstrumentations(http, express)        (extended)
    context-accessor.ts        # untouched — already reads real spans
    otel-span-exporter.ts      # untouched
  integrations/
    request-span-context.ts    # createRequestSpanContext — ORPHANED → delete      (removed)
    express/
      express-integration.ts   # remove middleware() + Randomness + synthetic ctx  (refactored)
    nestjs/
      nest-integration.ts      # drop Randomness + getInterceptor()                (refactored)
      pentastack-interceptor.ts# ONLY job was synthetic ctx → delete               (removed)
      pentastack.module.ts     # drop APP_INTERCEPTOR provider                      (refactored)
  delivery/
    http-exporter.ts           # untouched — uses fetch (undici), NOT http (see R4)
sample-app/
  index.ts                     # + express server route to demo a span tree        (extended)
tests/
  integrations/
    express-integration.test.ts# delete middleware describe; errorHandler stays     (modified)
    nest-integration.test.ts   # delete interceptor describes; filter/module stay   (modified)
    integration-contract.test.ts# factory: new ExpressIntegration() (no randomness) (modified)
  integration/
    request-context.test.ts    # Phase-5 E2E — intended change (see R3)            (modified)
    traces.test.ts             # NEW E2E: request → span tree + traceId match       (NEW)
```

## Spec-vs-code reconciliation (read before writing any code)

Five divergences between the Issue-2 ticket / spec snippets and the actual codebase, resolved
here in the phase-5/issue-1 precedent of explicit reconciliation notes. Do not copy the spec's
`Code Style` snippets verbatim.

### R1. The synthetic span context must be **removed**, not merely bypassed — it breaks SC5

Phase 5's `ExpressIntegration.middleware()` runs
`context.with(trace.setSpanContext(context.active(), syntheticCtx), next)` — it **overwrites**
the active context's span context with a bare synthetic `SpanContext` for the downstream handler.
Once Issue 2 registers HTTP/Express instrumentation (and `createSdk` already calls
`TracingBridge.setup()` unconditionally, from Issue 1), an incoming request gets a **real** HTTP
SERVER span. The synthetic middleware then clobbers it for downstream reads:

- Logs/errors emitted in the handler read the **synthetic** `traceId` (via `ContextAccessor`).
- The spans actually exported by `OtelSpanExporter` carry the **real** HTTP-span `traceId`.
- Result: `log.context.traceId !== spanRecord.context.traceId` → **Success Criterion 5 fails.**

Therefore the synthetic mechanism is deleted, not gated. A "synthetic only when no real span is
active" fallback is **explicitly rejected**: it would mask an instrumentation-patch failure by
stamping logs with an ID that matches no exported span — worse than an absent `traceId`.

Scope: this is part of Issue 2's definition of done (SC5 is unmeetable while synthetic context is
live), not a separable ticket.

### R2. Same bug lives in `PentastackInterceptor` (Nest) — delete it too

`PentastackInterceptor.intercept()` is the Nest twin of the Express middleware: its **only** job
is `context.with(trace.setSpanContext(active, syntheticCtx), …)`. Nest-on-platform-express is
covered by the same `instrumentation-http` + `instrumentation-express`, so the interceptor is now
both **redundant** and **correlation-breaking**. No Phase-6 SC and no E2E exercises Nest, but
shipping a known-broken Nest correlation path is worse than the diff. The lazy-correct fix is
**deletion** (less code), not a rewrite: remove `PentastackInterceptor`, drop `getInterceptor()`
from `NestIntegration`, drop the `APP_INTERCEPTOR` provider from `PentastackModule`. The
`PentastackExceptionFilter` (error capture) is **kept** — auto-instrumentation does not capture
errors into our `Sdk`.

### R3. `tests/integration/request-context.test.ts` is a **MODIFIED** file — intended, not a regression

The Phase-5 E2E asserts a log and an error from one request share a `traceId`. It currently gets
that `traceId` from the synthetic middleware. After R1 the `traceId` comes from the **real** HTTP
span created by auto-instrumentation. Required edits, all behavior-preserving at the assertion
level (still "log.traceId === error.traceId, 32-hex, non-zero"):

- Drop `app.use(integration.middleware())` (method no longer exists).
- Construct `new ExpressIntegration()` (no `Randomness` arg).
- Change `await sdk.deliver()` → `await sdk.shutdown()` **before** decoding payloads — `deliver()`
  alone does **not** flush the `BatchSpanProcessor`; `shutdown()` runs Issue-1's teardown-then-drain
  (`TracingBridge.teardown()` flushes the processor → enqueues spans → `drainForShutdown()` ships
  logs + errors + spans together). The assertion still filters by `kind`, so the new `span` events
  in the envelope don't perturb the log/error counts.

Flag in the file list as **MODIFIED (intended)** so "Phase 1–5 tests pass unchanged" is not read
as violated — the *behavior contract* (same-traceId correlation) is unchanged; only the *source*
of the traceId moved from synthetic to real, exactly as the ROADMAP mandates.

### R4. Self-instrumentation is **safe** because delivery uses `fetch` (undici), not `http`

`HttpExporter.export()` uses `fetch()` (`src/delivery/http-exporter.ts:10`). In Node 18+ `fetch`
is undici, **not** the core `http`/`https` module. `@opentelemetry/instrumentation-http` patches
only `http`/`https`, so it will **not** trace the SDK's own delivery POSTs — no
span→enqueue→POST→span telemetry loop. We add **only** http + express instrumentation (not
`instrumentation-undici`), so no ignore-hook is needed.

> **Doc-sync invariant (no-comments → must live in the doc):** delivery must not migrate from
> `fetch` to the `http` module without adding an `ignoreOutgoingRequestHook` for the DSN endpoint
> to `HttpInstrumentation`, or the SDK will trace itself into a loop.

### R5. Drop the explicit propagator — `NodeTracerProvider.register()` already installs W3C

The spec/issue snippet calls `propagation.setGlobalPropagator(new CompositePropagator({ … }))`.
Verified against the installed `@opentelemetry/sdk-trace-node@2.8.0`: `register()` with no
`config.propagator` **already** sets
`new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()] })`
(`NodeTracerProvider.js` `setupPropagator`, lines 33-41). So the explicit wiring is redundant —
**drop it** (ponytail). SC6 (incoming `traceparent` honored) is satisfied by the default
tracecontext propagator. No baggage wiring is added (no criterion needs it).

### R6. Jest cannot auto-instrument — SC5/SC6 split into jest-correlation + node-demo (discovered by the Slice 0 spike)

The Slice 0 load-order spike returned **0 spans** under jest, with **and** without dynamic
`import()` of express/supertest. Root cause (verified across three loaders): OTel
auto-instrumentation patches modules via `require-in-the-middle` (CJS) / `import-in-the-middle`
(ESM); **jest's module registry bypasses the Node `require` hook entirely**, and **tsx uses the
ESM loader** which the CJS hook never sees. A plain `node` (CJS) process patches correctly — a
standalone spike produced the full tree: `GET /` (server), `request handler - /` (express), `GET`
(client). So:

- **Producing spans is OTel's job** (auto-instrumentation; real loader only).
- **Correlating events to an active span, and shipping spans, is the SDK's job** (testable in jest
  given a span you create explicitly).

Resolution (replaces the express/supertest E2E the earlier slices assumed):

- **`traces.test.ts` proves correlation deterministically** by opening a **real** tracer span and
  emitting inside it — no express, no supertest, no reliance on RITM:
  ```ts
  const span = trace.getTracer('test').startSpan('GET /');
  context.with(trace.setSpan(context.active(), span), () => { console.log('hi'); });
  span.end(); await sdk.shutdown();
  // assert: a 'log' and a 'span' share one traceId; span.name === 'GET /'; startTime < endTime
  ```
  SC6 is proven by `propagation.extract({ traceparent })` → `startSpan(name, undefined, parentCtx)`
  → assert the span (and the shipped `SpanRecord`) carries the parent traceId. **Verified, not
  assumed:** the `register()`-default propagator does adopt the extracted parent.
  Test isolation: `trace.disable()` in `afterEach` (each `createSdk` re-registers a fresh global
  provider; without the reset the 2nd test's `register()` is a no-op and its tracer points at the
  1st, shut-down provider).
- **`request-context.test.ts` (R3)** keeps express but swaps the synthetic middleware for a
  **test-local real-span middleware** (`tracer.startSpan` + `res.on('finish', …)` +
  `context.with(setSpan, next)`) — it simulates, server-side, what auto-instrumentation does in
  prod, so the sync throw still lands in `errorHandler()` inside the span context. `deliver()` →
  `shutdown()` for the span flush.
- **Auto-instrumentation is proven by a runnable demo, not jest.** `scripts/trace-demo.cjs` (CJS,
  public `init()` API, `require('express')` after `init()`) run under plain `node` against the
  local collector shows the real `http → express` tree + a log sharing the traceId. **`sample-app/`
  is left as the logs/crash demo** — it runs via `tsx` (ESM), where auto-instrumentation silently
  produces zero spans, so wiring tracing there would look broken. The trace demo is a separate CJS
  entry point *because of* the loader constraint.

### R4 (confirmed) — `fetch` delivery is not client-instrumented

Empirically verified: under active `HttpInstrumentation`, an outgoing `fetch()` produces **no**
client span; an outgoing `http.request()` produces both client and server spans. `HttpExporter`
uses `fetch` (undici), so the SDK's own delivery POSTs are **not** traced — no self-instrumentation
loop, no ignore-hook needed. (A POST *server* span only appears if the collector runs in the
**same** process as the SDK — a test convenience, never the real deployment.)

> **Doc-sync / Phase-9 note:** ESM consumers must launch with
> `node --import @opentelemetry/instrumentation/hook.mjs` for auto-instrumentation to fire; CJS
> works out of the box. This is a real packaging constraint → flag for the Phase-9 README.

## Key design decisions

### 1. `TracingBridge.setup()` registers http + express instrumentation; `teardown()` unregisters

`registerInstrumentations({ instrumentations: [new HttpInstrumentation(), new
ExpressInstrumentation()], tracerProvider: this.provider })` is called inside `setup()` **after**
`this.provider.register()`. It returns an unregister disposer; store it as
`private unregister: (() => void) | undefined` and call it in `teardown()` **before**
`provider.shutdown()`. Unregistering on teardown keeps Jest workers from carrying patched
modules across `createSdk` lifecycles (test-isolation hygiene; in prod teardown == process exit,
so it is harmless there). No propagator call (R5).

### 2. `ExpressIntegration` loses `middleware()`, `Randomness`, and the helper import

Final shape — `name` + `setup`/`teardown` + `errorHandler()` only:

```ts
import type { Request, Response, NextFunction, ErrorRequestHandler } from 'express';
import { guard } from '../../foundation/guard';
import { Sdk } from '../../sdk';
import { Integration } from '../integration';

export class ExpressIntegration implements Integration {
  readonly name = 'express';
  private sdk: Sdk | undefined;

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  errorHandler(): ErrorRequestHandler {
    return (err: unknown, _req: Request, _res: Response, next: NextFunction): void => {
      guard(() => this.sdk?.captureException(err));
      next(err);
    };
  }
}
```

Constructor removed entirely (`new ExpressIntegration()`). Error correlation survives: the HTTP
span context is still active on Express's error path, so the captured `ErrorEvent` is enriched
with the real `traceId` by `ContextEnricher`.

### 3. Nest: delete `PentastackInterceptor`; `NestIntegration` and module keep only the filter

- Delete `src/integrations/nestjs/pentastack-interceptor.ts`.
- `NestIntegration`: drop `Randomness` ctor param, drop the `interceptor` field and
  `getInterceptor()`; keep `exceptionFilter` + `getExceptionFilter()` + `setup`/`teardown`/`name`.
- `PentastackModule.forRoot`: drop the `{ provide: APP_INTERCEPTOR, … }` provider; keep
  `{ provide: APP_FILTER, useValue: integration.getExceptionFilter() }`.

### 4. `createRequestSpanContext` is orphaned → delete `src/integrations/request-span-context.ts`

After R1+R2 it has no callers. Delete the file. **Keep** `Randomness.bytes` and the
`SystemRandomness`/`FixedRandomness` implementations untouched — `Randomness` is still injected
into `createSdk` (e.g. `RetryPolicy` jitter), and churning `bytes` across the interface + two
fakes + their tests for zero behavior change is the opposite of lazy. `bytes` becomes unused but
stays (cheap, plausible future need; documented here so it is not mistaken for a missing wire-up).

### 5. E2E flush = `sdk.shutdown()`, not `deliver()` or `forceFlush()`

Reuse Issue-1's teardown-then-drain: `request → await sdk.shutdown()` → assert on
`exporter.payloads`. `shutdown()` runs `TracingBridge.teardown()` (flushes the
`BatchSpanProcessor` → enqueues `SpanRecord`s) then `dispatcher.drainForShutdown()` (ships them).
One call exercises the real production path; no real timers, no `forceFlush` plumbing.

### 6. E2E correlation asserts on **any** exported span sharing the log's traceId — not an Express layer

A request may yield several spans (HTTP server span, Express layer spans). SC5 needs only that
**some** exported `SpanRecord` shares the log's `traceId`. Asserting "there exists a span with
`span.context.traceId === log.context.traceId`" (not "the express-router span") keeps SC5 robust
even if `ExpressInstrumentation` is the piece that fails to patch under Jest load order (R7) — the
HTTP SERVER span alone satisfies correlation.

### 7. Jest load-order is a **spike**, not a guess (Slice 0)

OTel instrumentation patches modules via `require-in-the-middle`; patching `express` after it is
already `import`ed at the top of a test file may not take. Rather than reason about RITM from
memory, Slice 0 writes the **smallest** test that fires one `supertest` request through a
`createSdk`-built `Sdk` and asserts ≥1 `SpanRecord` appears. If the natural top-of-file
`import express from 'express'` works → no workaround. If it does not → in the E2E file **only**,
`createSdk` first, then `const { default: express } = await import('express')` and
`const { default: request } = await import('supertest')` after, so instrumentation patches before
express loads. Local to one file; no global `setupFiles` harness.

### 8. Test-contamination audit (the non-obvious risk)

After Issue 2, every `createSdk` in the suite registers global http/express instrumentation in
its Jest worker, so any test that calls `createSdk` **and** drives an HTTP request now emits
`SpanRecord`s into its envelopes. Audit result (`grep -rln "supertest|request(|\.listen("
tests/`): **only** `tests/integrations/express-integration.test.ts` and
`tests/integration/request-context.test.ts` drive HTTP — both are already MODIFIED here.
`fault-isolation` / `flaky-delivery` do **not** make HTTP requests (verified: no supertest, no
`.listen`), so they produce no spans and stay green. Provider registration was already global from
Issue 1; spans being *produced* is the new part, and it is contained to those two files. Slice 8
re-verifies the whole suite.

### 9. Sample-app: minimal span-tree demo (http → express handler)

The existing `sample-app/index.ts` is a crash-demo script. Add a tiny Express server with one
route that logs, so an incoming request produces an `http` SERVER span + `express` handler spans —
the 2-level tree we can demonstrate with the http+express instrumentation in scope. `pg`/`redis`
hops (the ROADMAP's full `http → handler → db` tree) need `instrumentation-pg`/`-redis`, which the
spec defers ("add only what the sample app demonstrates") — out of Issue-2 scope; note it. The
sample-app is not under test beyond "runs without error"; keep the change small.

## Exact typed shapes (final)

### `package.json` (MODIFIED — three instrumentation packages added)

```jsonc
"dependencies": {
  // … existing Issue-1 OTel deps …
  "@opentelemetry/instrumentation": "^0.219.0",
  "@opentelemetry/instrumentation-http": "^0.219.0",
  "@opentelemetry/instrumentation-express": "^0.67.0"
}
```

Installed via `npm install @opentelemetry/instrumentation
@opentelemetry/instrumentation-http @opentelemetry/instrumentation-express`. (`-express` versions
on its own line, `0.67.x`; `-http` + `instrumentation` track the `0.2xx` line aligned to the OTel
2.x SDK.) `@opentelemetry/instrumentation` is declared explicitly — `registerInstrumentations`
lives there — rather than relied on transitively (same rationale as Issue-1's explicit
`@opentelemetry/core`).

### `src/tracing/tracing-bridge.ts` (MODIFIED — instrumentation registration + unregister)

```ts
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TraceIdRatioBasedSampler } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import {
  SEMRESATTRS_DEPLOYMENT_ENVIRONMENT,
  SEMRESATTRS_SERVICE_NAME,
  SEMRESATTRS_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { SdkConfig } from '../config/config';
import { Dispatcher } from '../delivery/dispatcher';
import { OtelSpanExporter } from './otel-span-exporter';

export class TracingBridge {
  private provider: NodeTracerProvider | undefined;
  private unregister: (() => void) | undefined;

  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig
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
        new BatchSpanProcessor(new OtelSpanExporter(this.dispatcher, this.config)),
      ],
    });
    this.provider.register();
    this.unregister = registerInstrumentations({
      instrumentations: [new HttpInstrumentation(), new ExpressInstrumentation()],
      tracerProvider: this.provider,
    });
  }

  teardown(): Promise<void> {
    this.unregister?.();
    this.unregister = undefined;
    return this.provider?.shutdown() ?? Promise.resolve();
  }
}
```

> No `setGlobalPropagator` (R5). `OtelSpanExporter` ctor takes `(dispatcher, config)` — the
> Issue-1 review removed the dead `clock` param; do not reintroduce it.

## TDD sequence (vertical slices)

Slices ordered so each is green before the next. New + modified tests under `tests/`
(auto-discovered by `testMatch: ['**/*.test.ts']`).

---

### Slice 0 — install deps + load-order spike (de-risks the whole E2E)

Install the three packages. Then write the **smallest** proof, `tests/integration/traces.test.ts`
with a single `it` (grown into the full E2E in Slice 6):

```ts
import express from 'express';
import request from 'supertest';
import { resolveConfig } from '../../src/config/resolve-config';
import { createSdk } from '../../src/sdk';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
import { decodePayload } from '../support/decode-payload';

it('auto-instruments an HTTP request into at least one SpanRecord', async () => {
  const exporter = new InMemoryExporter();
  const sdk = createSdk(
    resolveConfig({ dsn: 'https://k@ingest.pentastack.io/1', service: 'checkout', environment: 'test' }),
    { clock: new FakeClock(1000), exporter, randomness: new FixedRandomness(1),
      signals: new FakeProcessSignals(), processErrors: new FakeProcessErrors(), processExit: new FakeProcessExit() }
  );
  const app = express();
  app.get('/', (_req, res) => res.status(200).send('ok'));

  await request(app).get('/');
  await sdk.shutdown();

  const decoded = await Promise.all(exporter.payloads.map((p) => decodePayload(p)));
  const spans = decoded.filter(isDecodedEnvelope).flatMap((d) => d.events).filter((e) => e.kind === 'span');
  expect(spans.length).toBeGreaterThan(0);
});
```

Run it. **If green** → load order is fine; proceed with natural top-of-file imports. **If red
(zero spans)** → switch this file to `createSdk` first, then `await import('express')` /
`await import('supertest')` inside the test, and re-run. Record the outcome in the review. This
slice is the empirical answer to Decision 7 before any design depends on it.

> Reuses the `isDecodedEnvelope` / `DecodedEnvelope` helpers from `request-context.test.ts`
> (lift into the file or a small `tests/support` helper). `decodePayload` already decodes the
> gzipped envelope.

---

### Slice 1 — `TracingBridge` registers instrumentation and unregisters on teardown

**RED.** Add to `tests/tracing/tracing-bridge.test.ts`:

```ts
it('registers instrumentations on setup and unregisters on teardown', async () => {
  const { dispatcher } = recordingDispatcher();
  const bridge = new TracingBridge(dispatcher, config);
  bridge.setup();
  // an HTTP server request now produces a span (behavioral proof in Slice 0/6);
  // here assert the disposer path: teardown resolves and is idempotent
  await expect(bridge.teardown()).resolves.toBeUndefined();
  await expect(bridge.teardown()).resolves.toBeUndefined();
});
```

> The behavioral "instrumentation actually patches" assertion is Slice 0/6 (end-to-end). This
> slice locks the lifecycle: `setup()` stores an unregister disposer; `teardown()` calls it then
> `provider.shutdown()`, idempotently. Keep the existing Issue-1 cases (non-noop provider,
> sampling 0/1) — they stay green.

**GREEN.** Extend `setup()` with `registerInstrumentations(...)` storing `this.unregister`; extend
`teardown()` to call `this.unregister?.()` first. Re-run → green.

**REFACTOR.** None.

---

### Slice 2 — `ExpressIntegration` drops the synthetic middleware

**RED.** Edit `tests/integrations/express-integration.test.ts`: **delete** the
`describe('ExpressIntegration — middleware', …)` block entirely (the synthetic-context behavior is
gone). In the `errorHandler` describe, change `new ExpressIntegration(new FixedRandomness(1))` →
`new ExpressIntegration()` and remove `app.use(integration.middleware())` lines. Run → **fails to
compile** (`middleware` / ctor arg gone once the source is edited; drive red by editing the test
to the new API first).

**GREEN.** Apply Decision 2 to `src/integrations/express/express-integration.ts` (remove
`middleware()`, `Randomness`, `createRequestSpanContext` import, constructor). Update
`tests/integrations/integration-contract.test.ts:58` →
`() => new ExpressIntegration()`. Re-run both files → green. The errorHandler tests still prove
`captureException(err)` + `next(err)` propagation (including the guard path).

**REFACTOR.** None.

---

### Slice 3 — Nest drops the synthetic interceptor; keeps the exception filter

**RED.** Edit `tests/integrations/nest-integration.test.ts`: delete the
`describe('PentastackInterceptor', …)` block and its import; in `NestIntegration — wiring` delete
"returns the same interceptor and filter instances" (or reduce to the filter only); in
`PentastackModule` change the two assertions to expect **only** `APP_FILTER` (drop `APP_INTERCEPTOR`
expectations and the `getInterceptor()` reference); change every `new NestIntegration(new
FixedRandomness(1))` → `new NestIntegration()`. Run → fails to compile.

**GREEN.**
- Delete `src/integrations/nestjs/pentastack-interceptor.ts`.
- `src/integrations/nestjs/nest-integration.ts`: drop `Randomness` ctor param, the `interceptor`
  field, `getInterceptor()`; keep `exceptionFilter`/`getExceptionFilter()`/`setup`/`teardown`/`name`.
- `src/integrations/nestjs/pentastack.module.ts`: drop the `APP_INTERCEPTOR` provider (and its
  import if now unused); keep `APP_FILTER`.

Re-run → green. Confirm `src/integrations/nestjs/index.ts` subpath export does not re-export
`PentastackInterceptor` (adjust if it does).

**REFACTOR.** None.

---

### Slice 4 — delete the orphaned helper

**RED/GREEN.** Delete `src/integrations/request-span-context.ts`. `npm run typecheck` is the gate
— it fails if any import survived (it should not after Slices 2-3). Keep `Randomness.bytes`
(Decision 4). No test file targets the helper directly (verified: only the integrations imported
it).

---

### Slice 5 — Phase-5 E2E migrated to real spans (R3)

**RED.** Edit `tests/integration/request-context.test.ts`: drop
`app.use(integration.middleware())`; `new ExpressIntegration()`; `await sdk.deliver()` →
`await sdk.shutdown()` (move it before payload decode; remove the later `sdk.shutdown()` if it
duplicates). Run → red (compile, then possibly assertion until the source edits from Slices 2 land
— sequence after Slice 2).

**GREEN.** No new source — relies on Slices 1-2. The log + error now inherit the **real** HTTP
span `traceId`; assertions (`log.traceId === error.traceId`, 32-hex, non-zero) pass unchanged.

**REFACTOR.** None. Mark the file MODIFIED (intended) in the review.

---

### Slice 6 — full E2E: span tree + traceId correlation + W3C propagation

Grow `tests/integration/traces.test.ts` (from Slice 0) to the full SC5/SC6 proof:

```ts
it('a logged request yields a span sharing the log traceId', async () => {
  // build sdk + InMemoryExporter as Slice 0; wire ExpressIntegration().errorHandler() at the end
  const app = express();
  app.get('/', (_req, res) => { console.log('hi'); res.status(200).send('ok'); });

  await request(app).get('/');
  await sdk.shutdown();

  const events = /* decode + flatten as Slice 0 */;
  const logs = events.filter((e) => e.kind === 'log');
  const spans = events.filter((e) => e.kind === 'span');
  expect(logs.length).toBeGreaterThan(0);
  expect(spans.length).toBeGreaterThan(0);
  const logTrace = logs[0].context.traceId;
  expect(logTrace).toMatch(/^[a-f0-9]{32}$/);
  expect(spans.some((s) => s.context.traceId === logTrace)).toBe(true);   // SC5 (Decision 6)
});

it('honors an incoming W3C traceparent header (SC6)', async () => {
  const parentTrace = '0af7651916cd43dd8448eb211c80319c';
  const traceparent = `00-${parentTrace}-b7ad6b7169203331-01`;
  // … request(app).get('/').set('traceparent', traceparent); await sdk.shutdown();
  const spans = /* decode */;
  expect(spans.some((s) => s.context.traceId === parentTrace)).toBe(true);
});
```

> The W3C test needs `decodePayload` to surface span `startTime`/`endTime`/`name` if asserting
> SC "startTime < endTime" and "name non-empty" — extend the `DecodedEvent` shape used in the
> file to include those optional fields and assert them on the first span. `traceparent` is honored
> by the default propagator installed by `register()` (R5); no extra wiring.

**GREEN.** No new source if Slices 1-2 are in. If the W3C test fails, confirm the propagator
default (R5) and that the header reaches the patched `http` server.

**REFACTOR.** Extract the build-sdk + decode boilerplate into a local helper within the file
(not a shared module — one consumer).

---

### Slice 7 — sample-app span-tree demo

Add a minimal Express server route to `sample-app/index.ts` (Decision 9): after `init(...)`,
`app.get('/demo', …)` that logs a line, `app.listen(...)`. An incoming request shows
`http` + `express` spans at the collector. Keep the existing log/crash demos or guard them so the
server stays up. Not under automated test beyond `tsx sample-app/index.ts` running without error;
note `pg`/`redis` hops are additive (out of scope).

---

### Slice 8 — regression + contamination gate

Not a new test. Run `npm run typecheck`, `npm run build`, `npm test`. All green. Confirm the
contamination audit (Decision 8): only the two HTTP-driving files changed behavior; the rest of
the suite is untouched and green. The pre-existing "worker failed to exit" warning is unrelated
(BatchSpanProcessor timer is `.unref()`d and shut down by `teardown()`); not introduced here.

## File list

### New files

| Path | Contents |
|---|---|
| `tests/integration/traces.test.ts` | Slices 0+6: auto-instrumented span tree, SC5 traceId correlation, SC6 W3C propagation |

### Modified files

| Path | Change |
|---|---|
| `package.json` | + `@opentelemetry/instrumentation`, `-http`, `-express` deps |
| `src/tracing/tracing-bridge.ts` | `setup()` registers http+express instrumentation (stores unregister); `teardown()` unregisters then shuts down. No propagator (R5) |
| `src/integrations/express/express-integration.ts` | Remove `middleware()`, `Randomness`, `createRequestSpanContext`; ctor removed |
| `src/integrations/nestjs/nest-integration.ts` | Drop `Randomness`, `interceptor`, `getInterceptor()`; keep filter |
| `src/integrations/nestjs/pentastack.module.ts` | Drop `APP_INTERCEPTOR` provider; keep `APP_FILTER` |
| `src/integrations/nestjs/index.ts` | Drop any `PentastackInterceptor` re-export (if present) |
| `tests/integrations/express-integration.test.ts` | Delete middleware describe; errorHandler uses `new ExpressIntegration()` |
| `tests/integrations/nest-integration.test.ts` | Delete interceptor describes; module asserts `APP_FILTER` only; `new NestIntegration()` |
| `tests/integrations/integration-contract.test.ts` | Factory → `new ExpressIntegration()` |
| `tests/integration/request-context.test.ts` | **MODIFIED (intended, R3):** drop middleware; `new ExpressIntegration()`; `deliver()` → `shutdown()` |
| `sample-app/index.ts` | + Express server route demoing a span tree |

### Removed files

| Path | Reason |
|---|---|
| `src/integrations/request-span-context.ts` | `createRequestSpanContext` orphaned after R1+R2 |
| `src/integrations/nestjs/pentastack-interceptor.ts` | Only job was synthetic context (R2) |

### Untouched (explicitly verified)

- `src/tracing/otel-span-exporter.ts`, `src/tracing/context-accessor.ts` — Issue-1 / Phase-5, no change.
- `src/delivery/http-exporter.ts` — `fetch`/undici; safe from self-instrumentation (R4).
- `src/foundation/randomness.ts`, `system-randomness.ts`, `tests/support/fixed-randomness.ts` —
  `bytes` kept (Decision 4); `Randomness` still injected into `createSdk`.
- `fault-isolation` / `flaky-delivery` E2Es — no HTTP, produce no spans (Decision 8).

## Acceptance gate

```
npm install @opentelemetry/instrumentation @opentelemetry/instrumentation-http @opentelemetry/instrumentation-express
npm run typecheck      # clean — no orphaned imports, no any/as
npm run build          # clean — index/subpath surface still resolves
npm test               # full suite green (Phase 1–5 incl. modified E2E + new traces E2E)
npx tsx sample-app/index.ts   # runs without error (manual)
```

### Acceptance-criteria coverage

| Issue / spec criterion | Covered by |
|---|---|
| http + express instrumentation packages in `dependencies` | Slice 0 + `package.json` |
| Requests auto-instrumented — spans appear without manual `startSpan` | Slices 0, 6 |
| Incoming `traceparent` honored (SC6) | Slice 6 (W3C test) + R5 default propagator |
| `spanRecord.context.traceId === logRecord.context.traceId` (SC5) | Slice 6 (Decision 6) |
| `startTime < endTime`, `name` non-empty | Slice 6 |
| Synthetic context removed; ContextAccessor reads real spans (ROADMAP done-when) | Slices 2, 3, 5 (R1, R2) |
| Sample-app runs with tracing | Slice 7 |
| `build` + `typecheck` clean | Acceptance gate |
| Phase 1–5 pass (request-context migrated, intended) | Slices 5, 8 + R3 |
| No `any`/`as`, no comments, one thing per file | All edits reviewed against CLAUDE.md |

## Review Order

1. `package.json` — three instrumentation deps
2. `src/tracing/tracing-bridge.ts` — instrumentation registration + unregister; no propagator
3. `src/integrations/express/express-integration.ts` — middleware removed, errorHandler kept
4. `src/integrations/nestjs/pentastack-interceptor.ts` — **deleted**
5. `src/integrations/nestjs/nest-integration.ts` — interceptor dropped, filter kept
6. `src/integrations/nestjs/pentastack.module.ts` — `APP_FILTER` only
7. `src/integrations/request-span-context.ts` — **deleted**
8. `sample-app/index.ts` — span-tree demo route
9. `tests/integration/traces.test.ts` — the headline E2E (SC5 + SC6)
10. `tests/integration/request-context.test.ts` — migrated to real spans (R3)
11. `tests/integrations/express-integration.test.ts` — middleware describe removed
12. `tests/integrations/nest-integration.test.ts` — interceptor describes removed
13. `tests/integrations/integration-contract.test.ts` — factory updated
14. `tests/tracing/tracing-bridge.test.ts` — instrumentation lifecycle case
