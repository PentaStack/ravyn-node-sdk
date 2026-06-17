# Spec: Phase 5 — Request Context + Framework Integrations

> Status: **DRAFT — awaiting human approval.** Specify phase only. No Plan, Tasks, or
> implementation until this spec is approved. Companion to
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) (the contract) and
> [`../../../ROADMAP.md`](../../../ROADMAP.md) Phase 5 (the scope). Builds directly on the
> Phase 4 log-capture layer
> ([`../../phase-4/specs/phase-4-full-log-capture.md`](../../phase-4/specs/phase-4-full-log-capture.md)).

## Objective

Correlate every log and error to the request that caused it. Phase 4 completed logs signal
breadth; Phase 5 closes the correlation gap: every event that flows through the pipeline
exits with a `traceId`/`spanId` that ties it to the HTTP request that triggered it.

The headline demo: a single HTTP request that logs a line and then throws an error produces
two events at the collector — a `LogRecord` and an `ErrorEvent` — carrying the **same
`traceId`**. An E2E test on a real Express request asserts this.

**User:** SDK author (us), validating request correlation. **Success:** Phase 5 success
criteria below all pass.

**In scope (ROADMAP Phase 5):**

- OTel dependencies — `@opentelemetry/api` and `@opentelemetry/context-async-hooks` as
  regular dependencies. The `AsyncLocalStorageContextManager` is registered once in
  `createSdk` so `context.with()` propagates through async continuations.
- `Randomness.bytes(n)` — extend the existing `Randomness` interface and `SystemRandomness`
  implementation with `bytes(n: number): Buffer` so integrations can generate
  cryptographically-random trace/span IDs.
- `EventContext` extended — add `traceId?: string`, `spanId?: string`, `release?: string`.
- `SdkConfig` extended — add `release?: string` (resolved from `SdkOptions`).
- `SdkOptions` extended — add `release?: string`.
- `resolveConfig` updated — pass `release` through when present.
- `ContextAccessor` (`src/tracing/context-accessor.ts`) — a class wrapping
  `trace.getSpanContext(context.active())` from `@opentelemetry/api`. Returns
  `{ traceId: string; spanId: string } | undefined`; validates that both IDs are non-zero
  before returning (OTel marks all-zero IDs as invalid). Structurally fakeable for tests —
  no separate interface file needed.
- `createRequestSpanContext(randomness)` (`src/integrations/request-span-context.ts`) — a
  shared internal helper function that generates a W3C-compliant `SpanContext` from injected
  `Randomness`: `traceId` = 32 hex chars (128 bits), `spanId` = 16 hex chars (64 bits),
  `traceFlags: TraceFlags.SAMPLED`. Used by both `ExpressIntegration` and `NestIntegration`
  so ID generation is never duplicated.
- `ContextEnricher` (`src/processing/context-enricher.ts`) — the first real `Processor`.
  Receives a `ContextAccessor` and config (`service`, `environment`, `release?`) via
  constructor. `process(event)` returns a new frozen event with an enriched `context`:
  `service`, `environment`, `release` (if set), and `traceId`/`spanId` (if a span context
  is active). Replaces the stub pass-through pipeline; wired as the first processor in
  `createSdk`.
- `Integration` port (`src/integrations/integration.ts`) — `{ name: string; setup(sdk: Sdk):
  void; teardown(): void }`. `setup` is called at `createSdk` time; `teardown` at shutdown.
- `ExpressIntegration` (`src/integrations/express/express-integration.ts`) — implements
  `Integration`. `setup(sdk)` stores the sdk and randomness references.
  - `middleware()` — returns an Express `RequestHandler` that (a) calls
    `createRequestSpanContext(this.randomness)`, (b) wraps the context with
    `trace.setSpanContext(context.active(), spanCtx)`, (c) runs `context.with(ctx, next)` so
    every async continuation inside the handler inherits the span context.
  - `errorHandler()` — returns an Express `ErrorRequestHandler` that (a) emits the error to
    the sdk via `sdk.captureException(err)` and (b) calls `next(err)` so the host's own error
    handler still runs.
- `src/integrations/express/index.ts` — subpath entry `@pentastack/sdk/express`; re-exports
  `ExpressIntegration`.
- `NestIntegration` (`src/integrations/nestjs/nest-integration.ts`) — implements
  `Integration`. Provides two artifacts: a `PentastackInterceptor` (NestJS `NestInterceptor`)
  that opens the OTel context per request using `createRequestSpanContext`, and a
  `PentastackExceptionFilter` (NestJS `ExceptionFilter`) that calls
  `sdk.captureException(err)`. `setup` stores sdk/randomness; `teardown` clears them.
- `PentastackModule` (`src/integrations/nestjs/pentastack.module.ts`) — a NestJS `Module`
  that registers the interceptor and exception filter globally.
- `src/integrations/nestjs/index.ts` — subpath entry `@pentastack/sdk/nestjs`; re-exports
  `NestIntegration`, `PentastackModule`.
- `createSdk` wiring — `ContextEnricher` first in the `Pipeline`; `AsyncLocalStorage`
  context manager registered; integrations tear down on shutdown.
- `tsup.config.ts` updated — add `src/integrations/express/index.ts` and
  `src/integrations/nestjs/index.ts` as additional entry points for dual ESM+CJS output.
- `package.json` updated — `@opentelemetry/api` and `@opentelemetry/context-async-hooks` as
  `dependencies`; `express` and the NestJS packages as `peerDependencies`.
- E2E test (`tests/integration/request-context.test.ts`) — spins up a real Express app using
  `ExpressIntegration`, fires an HTTP request that logs a line then throws; asserts the
  `LogRecord` and `ErrorEvent` from the in-memory exporter carry the **same non-empty
  `traceId`**.

**Already shipped (consumed, not rebuilt):** full Phase 1-4 stack — `ConsoleSource`,
`PinoSource`, `WinstonSource`, `StdoutSource`, `BaseLogSource`, `WriteGuard`,
`detectEarlyLoad`, `GlobalErrorHooks`, `parseStack`, `toErrorEvent`,
`ErrorEvent`/`StackFrame`/`LogRecord`/`Attributes`, all delivery-layer classes, `guard()`,
`guardAsync()`, `Clock`, `Diagnostics`, `Lifecycle`, process ports, `Sdk` (the `Sink`),
`Processor`/`Pipeline` (pass-through, zero processors), `Dsn`, `Envelope`/`TelemetryEvent`/
`EventContext`, sample app + collector.

**Explicitly out of scope (deferred):**

- Real OTel tracer provider, sampler, span exporter → Phase 6 (`TracingBridge`).
- W3C `traceparent` header extraction from incoming requests → Phase 6 (TracingBridge adds
  propagation). Phase 5 always generates a fresh span context per request.
- More frameworks (Fastify, Koa) → on demand behind the `Integration` port.
- `LevelFilter`, `RateSampler`, `PiiRedactor` → Phase 8.
- Full `resolveConfig` precedence chain for all options → Phase 8.
- `NoopLogger` / `NoopExporter` wiring → Phase 9.
- Worker-thread `StdoutSource` / `fs.write` patch → Phase 9.

## Tech Stack

- **Language:** TypeScript, `strict` mode. Zero-tolerance rules from
  [`../../../CLAUDE.md`](../../../CLAUDE.md) apply.
- **Runtime:** Node 18+.
- **New regular dependencies:** `@opentelemetry/api` (any v1+), `@opentelemetry/context-async-hooks` (any v1+).
- **New peerDependencies (optional):** `express` (any v4+), `@nestjs/common` (any v10+),
  `@nestjs/core` (any v10+). Never hard deps; if absent the relevant integration simply is not
  usable, but the SDK core works fine.
- **Build:** tsup — dual ESM + CJS + `.d.ts`. Entry points extended with the two subpath entries.
- **Test:** Jest (unchanged).

## Commands

```
Build:        npm run build          # tsup → dist/ (ESM + CJS + .d.ts)
Type-check:   npm run typecheck      # tsc --noEmit
Test:         npm test               # jest
Single test:  npx jest <path> -t "<test name>"
Dev app:      npm run dev            # tsx sample-app/index.ts
Collector:    npm run collector      # tsx sample-app/collector.ts
```

## Project Structure

New and modified files only. **New** = new file; **(extended)** = existing file gains code;
**(refactored)** = shrinks because logic moves elsewhere.

```
src/
  config/
    config.ts                         # + release?: string                      (extended)
    options.ts                        # + release?: string                      (extended)
    resolve-config.ts                 # + pass release through                  (extended)
  model/
    event-context.ts                  # + traceId?, spanId?, release?           (extended)
  foundation/
    randomness.ts                     # + bytes(n: number): Buffer              (extended)
    system-randomness.ts              # + bytes(): crypto.randomBytes wrapper   (extended)
  tracing/
    context-accessor.ts               # ContextAccessor class                   (NEW)
  processing/
    context-enricher.ts               # ContextEnricher: Processor              (NEW)
  integrations/
    integration.ts                    # Integration port                        (NEW)
    request-span-context.ts           # createRequestSpanContext helper          (NEW)
    express/
      express-integration.ts          # ExpressIntegration                      (NEW)
      index.ts                        # subpath @pentastack/sdk/express         (NEW)
    nestjs/
      nest-integration.ts             # NestIntegration                         (NEW)
      pentastack.module.ts            # PentastackModule                        (NEW)
      index.ts                        # subpath @pentastack/sdk/nestjs          (NEW)
  sdk.ts                              # + ContextEnricher in Pipeline,
                                      #   AsyncLocalStorageContextManager reg,
                                      #   integrations teardown in Lifecycle    (extended)

package.json                          # + OTel deps, peerDeps                  (extended)
tsup.config.ts                        # + express/nestjs entry points           (extended)

tests/
  tracing/
    context-accessor.test.ts          # ContextAccessor unit tests              (NEW)
  processing/
    context-enricher.test.ts          # ContextEnricher unit tests              (NEW)
  integrations/
    integration-contract.test.ts      # Integration contract suite              (NEW)
    express-integration.test.ts       # ExpressIntegration unit tests           (NEW)
    nest-integration.test.ts          # NestIntegration unit tests              (NEW)
  integration/
    request-context.test.ts           # E2E: real Express → same traceId        (NEW)
```

## Code Style

Key snippets for patterns that appear for the first time in Phase 5.

**`ContextAccessor` — reads OTel active span context:**

```ts
import { context, trace, isValidSpanId, isValidTraceId } from '@opentelemetry/api';

export class ContextAccessor {
  getSpanContext(): { traceId: string; spanId: string } | undefined {
    const sc = trace.getSpanContext(context.active());
    if (sc === undefined || !isValidTraceId(sc.traceId) || !isValidSpanId(sc.spanId)) {
      return undefined;
    }
    return { traceId: sc.traceId, spanId: sc.spanId };
  }
}
```

`trace.getSpanContext(context.active())` reads a bare `SpanContext` (set by `trace.setSpanContext` in
integrations during Phase 5) AND real `Span` objects (Phase 6 `TracingBridge`). The validity
check rejects all-zero IDs which OTel uses for the root/invalid context.

**`createRequestSpanContext` — shared W3C ID generator:**

```ts
import { SpanContext, TraceFlags } from '@opentelemetry/api';
import { Randomness } from '../foundation/randomness';

export function createRequestSpanContext(randomness: Randomness): SpanContext {
  return {
    traceId: randomness.bytes(16).toString('hex'),
    spanId: randomness.bytes(8).toString('hex'),
    traceFlags: TraceFlags.SAMPLED,
  };
}
```

`Randomness.bytes(16)` produces 16 random bytes → 32-char lowercase hex = W3C traceId.
`Randomness.bytes(8)` → 16-char hex = W3C spanId. Both resolve to non-zero values from
`crypto.randomBytes`.

**`ContextEnricher` — first real Processor:**

```ts
import { Processor } from './processor';
import { TelemetryEvent } from '../model/telemetry-event';
import { ContextAccessor } from '../tracing/context-accessor';

export class ContextEnricher implements Processor {
  constructor(
    private readonly accessor: ContextAccessor,
    private readonly service: string,
    private readonly environment: string,
    private readonly release: string | undefined
  ) {}

  process(event: TelemetryEvent): TelemetryEvent {
    const span = this.accessor.getSpanContext();
    return Object.freeze({
      ...event,
      context: Object.freeze({
        service: this.service,
        environment: this.environment,
        ...(this.release !== undefined && { release: this.release }),
        ...(span !== undefined && { traceId: span.traceId, spanId: span.spanId }),
      }),
    });
  }
}
```

Config values are always authoritative for `service`/`environment`/`release`. `traceId`/`spanId`
come from the active OTel context; absent outside a request scope (returns `undefined`).

**`ExpressIntegration` — middleware + error handler:**

```ts
import { context, trace } from '@opentelemetry/api';
import type { Request, Response, NextFunction, RequestHandler, ErrorRequestHandler } from 'express';
import { createRequestSpanContext } from '../request-span-context';
import { Integration } from '../integration';
import { Sdk } from '../../sdk';
import { Randomness } from '../../foundation/randomness';

export class ExpressIntegration implements Integration {
  readonly name = 'express';
  private sdk: Sdk | undefined;
  private randomness: Randomness | undefined;

  setup(sdk: Sdk, randomness: Randomness): void {
    this.sdk = sdk;
    this.randomness = randomness;
  }

  teardown(): void {
    this.sdk = undefined;
    this.randomness = undefined;
  }

  middleware(): RequestHandler {
    return (_req: Request, _res: Response, next: NextFunction): void => {
      const spanCtx = createRequestSpanContext(this.randomness!);
      const ctx = trace.setSpanContext(context.active(), spanCtx);
      context.with(ctx, next);
    };
  }

  errorHandler(): ErrorRequestHandler {
    return (err: unknown, _req: Request, _res: Response, next: NextFunction): void => {
      this.sdk?.captureException(err);
      next(err);
    };
  }
}
```

`context.with(ctx, next)` propagates the span context through every async continuation
inside the handler chain — the heart of the correlation mechanism.

**`AsyncLocalStorageContextManager` registration in `createSdk`:**

```ts
import { context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';

// in createSdk, before sources are installed:
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
```

Called in `createSdk`, not at import time (design principle 2). Replaces the OTel default
`NoopContextManager` so `context.with()` propagates through `AsyncLocalStorage` chains.

**`Integration` port:**

```ts
import { Sdk } from '../sdk';

export interface Integration {
  readonly name: string;
  setup(sdk: Sdk): void;
  teardown(): void;
}
```

## Testing Strategy

- **Contract suite** (`integration-contract.test.ts`) — `describeIntegrationContract(name,
  factory)` helper asserting the port's behavioral guarantees for every implementation:
  `setup()` stores sdk reference; `teardown()` clears it; can `setup` again after `teardown`.
- **`ContextAccessor` unit tests** — mock OTel context: call `context.with(trace.setSpanContext(
  context.active(), fakeSpanCtx), () => { /* assert getSpanContext returns fakeSpanCtx */ })`.
  Also assert all-zero traceId returns `undefined`.
- **`ContextEnricher` unit tests** — inject a fake `ContextAccessor` (plain object with
  `getSpanContext` method); assert enriched event has correct `service`, `environment`,
  `release`, `traceId`, `spanId`. Assert `null` span context → `traceId`/`spanId` absent
  from output context.
- **`ExpressIntegration` unit tests** — verify `middleware()` opens OTel context (call
  `context.active()` inside `next` and assert `trace.getSpanContext` returns a valid span
  context); verify `errorHandler()` calls `sdk.captureException` with the error and calls
  `next(err)`.
- **`NestIntegration` unit tests** — verify interceptor opens OTel context; verify exception
  filter calls `sdk.captureException`.
- **E2E test** (`request-context.test.ts`) — builds real `Sdk` with in-memory exporter;
  wires `ExpressIntegration` onto a real Express app; fires a `GET /` via `supertest` that
  calls `logger.info('hello')` then throws; asserts:
  - Exactly one `LogRecord` and one `ErrorEvent` in the exporter.
  - `log.context.traceId === error.context.traceId` (equality, not a fixed value).
  - Both `traceId` values are 32-char non-zero hex strings.
- **Context manager in tests** — `ContextEnricher` tests inject a fake `ContextAccessor`
  (no OTel context setup needed). `ExpressIntegration` and E2E tests require the context
  manager to be active; each test file's `beforeAll` registers
  `new AsyncLocalStorageContextManager().enable()`. Test isolation: re-registering is
  idempotent in practice; if OTel logs a diagnostic, suppress it in the test environment.
- **Determinism:** no real network, no real timers for unit tests. E2E uses `supertest` (no
  open port, in-process HTTP). In-memory exporter records events.
- **Coverage:** 85% program-wide target (ARCHITECTURE.md §18).
- **No regressions:** all Phase 1-4 tests pass unchanged.

## Boundaries

**Always:**

- Follow `ARCHITECTURE.md` §10: `ContextEnricher` is the first processor in the chain; it
  must return a **new frozen object** — never mutate the incoming event.
- `createRequestSpanContext` is the one place traceId/spanId are generated — not inline in
  each integration.
- `context.setGlobalContextManager` is called in `createSdk` only (never at import time —
  design principle 2).
- `ExpressIntegration.errorHandler()` must call `next(err)` whether or not `captureException`
  succeeds — the host's error handling chain must not be broken.
- Every path through `middleware()` and `errorHandler()` is wrapped in `guard()` so SDK
  faults never throw into Express.
- All emitted events are frozen value objects: `Object.freeze(...)`.
- Strongly typed (no `any`, no `as`), no comments, one thing per file, role-based names.
- `npm run typecheck` and `npm test` clean before any commit.

**Ask first:**

- Adding any new runtime dependency beyond the two OTel packages.
- W3C `traceparent` header reading in Phase 5 (deferred to Phase 6 — if a real consumer needs
  it before Phase 6, escalate rather than adding partial propagation).
- Changing the `Integration` interface signature.
- Wiring integrations automatically in `createSdk` vs. requiring explicit user wiring.

**Never:**

- Call `context.setGlobalContextManager` at module import time.
- Let `middleware()` or `errorHandler()` throw into Express.
- Generate all-zero traceId or spanId (OTel treats them as invalid; `crypto.randomBytes` will
  never produce all zeros in practice, but the validity guard in `ContextAccessor` is the
  safety net).
- Emit the same error twice (once from `GlobalErrorHooks` and once from `ExpressIntegration`)
  — both may fire; that is acceptable, and the host controls which takes precedence via `next(err)`.
- Add Phase 6+ machinery here (real TracerProvider, sampler, OtelSpanExporter, W3C propagation).
- Capture DSN / public key in any `context` or `attributes` field.

## Success Criteria

1. `npm run build` and `npm run typecheck` are clean (zero type errors).
2. **`EventContext` schema:** every emitted event has `service`, `environment`, and (when
   inside a request) `traceId`/`spanId` — no non-frozen objects, no `any`.
3. **`ContextAccessor`:** `getSpanContext()` returns the active span context (traceId/spanId)
   when inside `context.with(trace.setSpanContext(...), ...)`, and returns `undefined` outside
   any span context — asserted by `context-accessor.test.ts`.
4. **`ContextEnricher`:** stamps correct `service`, `environment`, `release`, `traceId`,
   `spanId` from config + injected `ContextAccessor`; returns new frozen event; passes through
   when no span context is active — asserted by `context-enricher.test.ts`.
5. **`Integration` contract:** both `ExpressIntegration` and `NestIntegration` pass
   `describeIntegrationContract` — asserted by `integration-contract.test.ts`.
6. **`ExpressIntegration` behavior:** `middleware()` opens OTel context so `ContextAccessor`
   returns a non-null span context inside the request handler; `errorHandler()` calls
   `sdk.captureException(err)` and always calls `next(err)` — asserted by
   `express-integration.test.ts`.
7. **`NestIntegration` behavior:** interceptor opens OTel context; exception filter calls
   `sdk.captureException` — asserted by `nest-integration.test.ts`.
8. **E2E (the headline demo):** `request-context.test.ts` confirms that a single Express
   request producing a log and an error yields `log.context.traceId === error.context.traceId`
   and both are 32-char non-zero hex strings.
9. **No regressions:** all Phase 1-4 tests pass unchanged; `ContextEnricher` now produces
   non-null `context.service` on every event (previously set by individual sources).
10. **Subpath exports:** `import { ExpressIntegration } from '@pentastack/sdk/express'` and
    `import { NestIntegration } from '@pentastack/sdk/nestjs'` resolve correctly in both ESM
    and CJS.

## Open Questions

1. **`ContextAccessor`: `trace.getActiveSpan()` vs `trace.getSpanContext(context.active())`.**
   `ARCHITECTURE.md` §12 says "`ContextAccessor` wraps `trace.getActiveSpan()`." In Phase 5
   there are no real `Span` objects — only bare `SpanContext` values set via
   `trace.setSpanContext`. `trace.getSpanContext(context.active())` reads both bare contexts
   (Phase 5) and real spans (Phase 6), making it the universal reader. **Recommendation: use
   `trace.getSpanContext(context.active())` and update `ARCHITECTURE.md` §12 at doc-sync time.**

2. **`context.setGlobalContextManager` re-registration in tests.** `createSdk` calls this in
   production. Tests that call `createSdk` multiple times re-register. OTel replaces the old
   manager; behavior is correct but OTel may emit a console warning. **Recommendation:** each
   test file that needs the context manager registers it explicitly in `beforeAll`; unit tests
   that don't need real propagation inject a fake `ContextAccessor` and never call `createSdk`.
   If OTel diagnostics warnings appear in test output, suppress them with a Jest `--silent`
   flag or a `globalSetup` that installs the manager once.

3. **`Integration.setup` signature.** The `ARCHITECTURE.md` §8 shows `setup(sdk: Sdk): void`.
   `ExpressIntegration` and `NestIntegration` also need `Randomness` to generate span IDs.
   Two options: (A) add `Randomness` as a constructor parameter to the integration classes
   (supplied by `createSdk` at composition time — consistent with DI principle 3); (B) thread
   it through the `setup(sdk, randomness)` signature (changes the `Integration` port).
   **Recommendation: option (A) — constructor injection for `Randomness`; `setup(sdk: Sdk):
   void` stays as-is per the architecture contract.**

4. **Automatic integration wiring in `createSdk`.** Should `createSdk` automatically register
   `ExpressIntegration` when `express` is detected in `require.cache` (like Pino/Winston
   sources in Phase 4)? Or does the user explicitly call `sdk.addIntegration(integration)`?
   **Recommendation: explicit user wiring for Phase 5.** The user imports from
   `@pentastack/sdk/express` and wires `app.use(integration.middleware())`. Auto-wiring an HTTP
   framework is more invasive than auto-wiring a logger — the user controls Express
   middleware ordering. Document in the sample app.
