# Plan: Issue 3 — `Integration` port + `ExpressIntegration` + `createRequestSpanContext` + E2E

> Slice of [`../specs/phase-5-request-context.md`](../specs/phase-5-request-context.md).
> Issue: [`../issues/03-express-integration.md`](../issues/03-express-integration.md).
> Locked conventions: [`../issues/README.md`](../issues/README.md). Contract:
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §8 (Integration port), §10 (pipeline),
> §18 (testing). Builds on Issue 1
> ([`./issue-01-otel-context-foundation-plan.md`](./issue-01-otel-context-foundation-plan.md))
> and Issue 2 ([`./issue-02-context-enricher-plan.md`](./issue-02-context-enricher-plan.md)).

## Context

### What Issues 1 + 2 shipped (committed, consumed here)

- `src/foundation/randomness.ts` — `Randomness` now has `bytes(count: number): Buffer` in addition
  to `next(): number`. `SystemRandomness` wraps `crypto.randomBytes`; `tests/support/fixed-randomness.ts`
  `FixedRandomness` returns `Buffer.alloc(count, value)` from `bytes`.
- `src/model/event-context.ts` — `EventContext` now carries optional `traceId?`, `spanId?`,
  `release?` alongside required `service`/`environment`.
- `src/tracing/context-accessor.ts` — `ContextAccessor` (NEW in Issue 1). Reads
  `trace.getSpanContext(context.active())`, validates non-zero IDs, returns
  `{ traceId; spanId } | undefined`. Structurally fakeable (no interface file).
- `src/processing/context-enricher.ts` — `ContextEnricher implements Processor` (NEW in Issue 2).
  Constructor `(accessor, service, environment, release)`. `process(event)` returns a new frozen
  event whose `context` is `{ service, environment, release?, traceId?, spanId? }` — `traceId`/`spanId`
  filled **only when a span context is active**. **It overwrites `context` entirely**, so the
  static context an event arrives with is irrelevant — the active OTel span context is authoritative.
- `src/sdk.ts` — `createSdk` already:
  - registers `otelContext.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())`
    (sdk.ts:206) — **the context manager the E2E relies on is already wired**;
  - wires `Pipeline([contextEnricher])` as the only processor (sdk.ts:202);
  - accepts a `randomness?: Randomness` dependency (default `SystemRandomness`).
- OTel deps are already in `package.json` `dependencies`: `@opentelemetry/api ^1.9.1`,
  `@opentelemetry/context-async-hooks ^2.8.0`.

### Current shapes Issue 3 builds on (verbatim)

```ts
// src/foundation/randomness.ts
export interface Randomness {
  next(): number;
  bytes(count: number): Buffer;
}
```

```ts
// src/foundation/guard.ts
export function guard<T>(work: () => T, onFault?: (error: unknown) => void): T | undefined;
export async function guardAsync<T>(
  work: () => Promise<T>,
  onFault?: (error: unknown) => void
): Promise<T | undefined>;
```

```ts
// src/tracing/context-accessor.ts  (structurally fakeable — used in context-enricher.test.ts as
// `const noSpan: ContextAccessor = { getSpanContext: () => undefined }`)
export class ContextAccessor {
  getSpanContext(): { traceId: string; spanId: string } | undefined { /* ... */ }
}
```

```ts
// src/sdk.ts — Sdk is the Sink; the two host-boundary methods this issue calls:
export class Sdk implements Sink {
  captureException(error: unknown): void { /* guard(() => emit(toErrorEvent(...))) */ }
  emit(event: TelemetryEvent): void { /* guard(() => dispatcher.enqueue(pipeline.run(event))) */ }
  async deliver(): Promise<void> { /* flush dispatcher */ }
  async shutdown(): Promise<void> { /* lifecycle.shutdown */ }
}
export function createSdk(config: SdkConfig, dependencies?: { clock?; exporter?; randomness?;
  signals?; processErrors?; processExit?; diagnostics? }): Sdk;
```

```ts
// src/delivery/in-memory-exporter.ts — stores whole envelopes, NOT individual events
export class InMemoryExporter implements Exporter {
  readonly payloads: ExportPayload[] = [];
  export(payload: ExportPayload): Promise<ExportResult> { this.payloads.push(payload); return ...; }
}
// ExportPayload = { body: Buffer; contentEncoding: string } — gzipped JSON envelope
// tests/support/decode-payload.ts: decodePayload(payload) → gunzip → JSON.parse → { sentAt, sdk, events: [...] }
```

### Two divergences between the spec's Code Style snippet and the locked conventions (resolved here)

1. **`ExpressIntegration.setup` signature.** The spec §Code Style snippet (lines 267–275) shows
   `setup(sdk: Sdk, randomness: Randomness)` and stores both. **The issue text, the `Integration`
   port snippet (spec lines 311–320), and README locked convention 3 all mandate
   `setup(sdk: Sdk): void`** with `Randomness` injected via the constructor. This plan follows the
   issue/port: constructor `(private readonly randomness: Randomness)`, `setup(sdk)` stores sdk only,
   `teardown()` clears sdk only. The spec's two-arg `setup` snippet is the stale one → **doc-sync flag**,
   not implemented.

2. **`createSdk` "integrations teardown in Lifecycle".** The spec Project Structure (lines 156–158)
   lists `sdk.ts` gaining "integrations teardown in Lifecycle." **The Issue 3 task file does not touch
   `sdk.ts`,** and README locked convention 4 mandates **explicit user wiring** (no integration
   registry, no auto-teardown). This issue does **not** modify `sdk.ts`. The user wires
   `app.use(integration.middleware())` / `app.use(integration.errorHandler())` and calls
   `integration.teardown()` themselves. The "teardown in Lifecycle" line is a deferred/unbuilt idea
   → **doc-sync flag**.

## What ships in this issue

- `Integration` port (`src/integrations/integration.ts`).
- `createRequestSpanContext` helper (`src/integrations/request-span-context.ts`).
- `ExpressIntegration` (`src/integrations/express/express-integration.ts`) + subpath barrel
  (`src/integrations/express/index.ts`).
- `package.json`: `express` peer dependency (optional) + dev deps for testing
  (`express`, `@types/express`, `supertest`, `@types/supertest`); `exports` map gains `"./express"`.
- `tsup.config.ts`: add `src/integrations/express/index.ts` as an entry point.
- Tests: `tests/integrations/integration-contract.test.ts` (exported `describeIntegrationContract`
  + ExpressIntegration leg), `tests/integrations/express-integration.test.ts` (unit),
  `tests/integration/request-context.test.ts` (E2E).

### What does NOT ship (deferred to Issue 4 / later)

- `NestIntegration`, `PentastackModule`, `src/integrations/nestjs/*`, NestJS peer deps, the
  `src/integrations/nestjs/index.ts` tsup entry, `nest-integration.test.ts` → **Issue 4**.
- Any `sdk.ts` change (auto-detect, integration registry, teardown-in-Lifecycle) → not in Phase 5
  (README convention 4 — explicit user wiring).
- W3C `traceparent` header extraction, real `TracerProvider`/sampler/span exporter → Phase 6.

## Key design decisions

### 1. `Integration.setup(sdk)` only; `Randomness` is constructor-injected

**Chosen:** the port is exactly the issue snippet —

```ts
export interface Integration {
  readonly name: string;
  setup(sdk: Sdk): void;
  teardown(): void;
}
```

`ExpressIntegration` takes `Randomness` in its constructor (DI principle 3 — collaborators arrive
via constructor; the composition root supplies it). `setup(sdk)` stores the sdk; `teardown()`
clears it. `Randomness` is `private readonly` and never cleared — it is construction-final, not
per-lifecycle state.

**Rejected — `setup(sdk, randomness)` (the spec Code Style snippet):** threading `Randomness`
through `setup` widens the port for every implementation and contradicts README convention 3 and
spec Open Question #3's accepted recommendation (option A). Constructor injection keeps the port
minimal and the wiring in one place. Recorded as a doc-sync divergence.

### 2. `middleware()` — guard wraps ID-gen + `setSpanContext` **only**, never `context.with(ctx, next)`

**Chosen:** the SDK work that can fault (generating IDs, building the OTel context) is inside
`guard()`; the propagation call `context.with(ctx, next)` is **outside** it; `next()` fires exactly
once on every path.

```ts
middleware(): RequestHandler {
  return (_req: Request, _res: Response, next: NextFunction): void => {
    const ctx = guard(() =>
      trace.setSpanContext(context.active(), createRequestSpanContext(this.randomness))
    );
    if (ctx === undefined) {
      next();
      return;
    }
    context.with(ctx, next);
  };
}
```

**Why not wrap the whole body** (the literal reading of "entire body wrapped in `guard()`"): if
`context.with(ctx, next)` were inside the `guard`, then a downstream synchronous throw from `next`
(the route's `throw new Error('boom')`) would be **swallowed by the SDK's `guard`**, never reaching
Express's `errorHandler` — breaking the headline demo and silently eating host errors. `guard` must
cover only SDK-owned work. The discriminating constraint: **the route's throw must reach
`errorHandler`, and `next` must be called exactly once (no hang, no double-call).** This structure
satisfies it on both branches (success → `context.with(ctx, next)`; SDK fault → `next()`).

**Arity preserved:** the returned arrow declares **3** parameters (`_req, _res, next`). Express keys
plain middleware off `fn.length !== 4`; keeping 3 declared params is load-bearing.

### 3. `errorHandler()` — `next(err)` unconditional and outside the guard

**Chosen:**

```ts
errorHandler(): ErrorRequestHandler {
  return (err: unknown, _req: Request, _res: Response, next: NextFunction): void => {
    guard(() => this.sdk?.captureException(err));
    next(err);
  };
}
```

`guard` wraps only `this.sdk?.captureException(err)`; `next(err)` always runs, even if
`captureException` throws — the host's error chain is never broken (spec Boundaries: "must call
`next(err)` whether or not `captureException` succeeds"). `this.sdk?.` (optional chaining) makes the
handler a safe no-op if `errorHandler()` is used before `setup()` or after `teardown()`.

**Arity preserved:** the returned arrow declares **4** parameters (`err, _req, _res, next`). Express
recognizes an error handler **only** when `fn.length === 4`; a `guard`-wrapped inner function must
not collapse the declared arity. The arrow itself is the handler — arity is correct.

**Why `guard(...)` without an `onFault`:** `Sdk.captureException` already swallows-and-records
internally; this outer `guard` is the belt-and-suspenders boundary the spec mandates ("every path
… wrapped in `guard()`"). No diagnostics handle is available to the integration (it holds only
`sdk`), and double-recording is undesirable — a bare `guard` that simply prevents a throw into
Express is correct here.

### 4. `createRequestSpanContext` is the one place IDs are generated

**Chosen:** the pure helper from the spec verbatim — `randomness.bytes(16).toString('hex')` (32 hex
chars, W3C traceId), `randomness.bytes(8).toString('hex')` (16 hex chars, W3C spanId),
`traceFlags: TraceFlags.SAMPLED`. Both `ExpressIntegration` (this issue) and `NestIntegration`
(Issue 4) call it so ID generation is never duplicated (spec Boundaries). It returns the OTel
`SpanContext` type directly — no `as`, no custom shape.

### 5. Express types are `import type` only — runtime-free, peer-dependency-safe

**Chosen:** `import type { Request, Response, NextFunction, RequestHandler, ErrorRequestHandler }
from 'express';`. Type-only imports are erased at compile time, so the built module never `require`s
`express` — honoring the optional `peerDependency` (the SDK core works without Express installed).
Runtime imports are only `@opentelemetry/api` (a hard dependency) and the internal helper/port.

### 6. Tests use a **real** `Sdk` + `jest.spyOn`, because `Sdk` is nominal

**Chosen:** `Sdk` has `private` members, so TypeScript treats it nominally — no `as`-free structural
fake exists. The contract suite and `express-integration.test.ts` build a real Sdk via
`createSdk(config, { exporter: new InMemoryExporter(), clock: new FakeClock(0), randomness:
new FixedRandomness(1), signals/processErrors/processExit: fakes })`, then `jest.spyOn(sdk,
'captureException')` to assert calls. This is the no-`as` path and tests the genuine boundary.

**Rejected — a hand-rolled `as Sdk` double:** banned by CLAUDE.md (no `as`). **Rejected — extracting
an `Sdk` interface just for tests:** over-engineering for one issue; the real Sdk is cheap to build
with fakes and is what production wires.

**`Request`/`Response` are also obtained cast-free — both unit tests drive the handlers through a
real one-route Express app + `supertest`, never fabricated `req`/`res`.** Synthesizing a `Request`
or `Response` value by hand forces `{} as Request` (banned). Driving `middleware()`/`errorHandler()`
through `app.use(integration.middleware())` / a `GET` route / `app.use(integration.errorHandler())`
and firing `request(app).get('/')` hands the handlers genuine Express `req`/`res` objects with zero
casts. The handlers ignore `req`/`res` anyway (params are `_req`/`_res`), so a real app is the
minimal cast-free way to exercise them. The "open context" assertion runs **inside the route
handler** (`trace.getSpanContext(context.active())` captured into a closure variable); the
"errorHandler forwards" assertions run by registering a probing error-middleware **after**
`integration.errorHandler()` that records the `err` it receives (proving `next(err)` propagated).
The context manager is registered by neither `createSdk` (unit tests build their own app, not always
an Sdk) — so the unit file still registers `AsyncLocalStorageContextManager` in `beforeAll`
(Decision 10).

### 7. `FixedRandomness(1)` (NON-zero) in every test that opens a span context

**Chosen:** `new FixedRandomness(1)` for unit and E2E. `FixedRandomness.bytes(n)` returns
`Buffer.alloc(n, value)`; value `0` → all-zero traceId → `isValidTraceId` false → `ContextAccessor`
returns `undefined` → no traceId is stamped → the E2E and middleware assertions fail. Value `1`
produces a non-zero, all-`0x01` buffer → `'01'.repeat(16)` traceId / `'01'.repeat(8)` spanId, both
valid. This keeps tests deterministic (CLAUDE.md: injected randomness, no real entropy) while
satisfying the validity guard.

**Why the E2E asserts the regex, not a fixed value:** the headline criterion is
`log.context.traceId === error.context.traceId` (equality). With both IDs absent (the failure mode
where the context manager isn't propagating) bare equality `undefined === undefined` would pass
falsely. The extra assertion `expect(traceId).toMatch(/^[a-f0-9]{32}$/)` + `not.toMatch(/^0{32}$/)`
closes that false-positive. (With `FixedRandomness(1)` the value is `'01'.repeat(16)`, which matches
`/^[a-f0-9]{32}$/` and is non-zero.)

### 8. `package.json` `exports` map gains `"./express"` (tsup entry alone is insufficient)

**Chosen:** add a `"./express"` conditional export pointing at the built artifacts plus the tsup
entry. The acceptance criterion "`@pentastack/sdk/express` subpath resolves and re-exports
`ExpressIntegration`" requires Node's resolver to find the subpath — `tsup` only **emits** the files;
the `exports` map is what makes `import … from '@pentastack/sdk/express'` resolve.

```jsonc
"exports": {
  ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js", "require": "./dist/index.cjs" },
  "./express": {
    "types": "./dist/integrations/express/index.d.ts",
    "import": "./dist/integrations/express/index.js",
    "require": "./dist/integrations/express/index.cjs"
  }
}
```

The emitted paths mirror the source path under `dist/` (tsup preserves entry directory structure).
**Exact emitted filenames can only be confirmed by `npm run build`** (cannot run during planning) —
the acceptance gate verifies `dist/integrations/express/index.{js,cjs,d.ts}` exist and the subpath
resolves; adjust the `exports` paths if tsup flattens differently.

### 9. E2E captures exactly one `LogRecord` + one `ErrorEvent`; extraction flattens all payloads

**Chosen scenario:** a real Express app, `ExpressIntegration.middleware()` registered first, a route
`GET /` that runs `console.log('hello')` then `throw new Error('boom')`, and
`ExpressIntegration.errorHandler()` registered last. `supertest` fires the request in-process (no
open port).

- `console.log('hello')` is captured by the **already-installed `ConsoleSource`** → one `LogRecord`
  with `source: 'console'`, emitted synchronously inside `context.with(ctx, next)`, so the pipeline's
  `ContextEnricher` reads the active span context and stamps the traceId.
- **`StdoutSource` does not also capture it:** `ConsoleSource.doInstall` sets `writeGuard.active =
  true` around the underlying `process.stdout.write`, and `StdoutSource.onWrite` skips while
  `writeGuard.active` is true (verified in `src/capture/sources/stdout-source.ts`). So `console.log`
  yields exactly one record, not two.
- The `throw` is caught by Express **synchronously inside** the `context.with` continuation and
  routed to `errorHandler` → `sdk.captureException(err)` → one `ErrorEvent`, also under the active
  span context. **`GlobalErrorHooks` does not fire** — Express catches the synchronous route throw;
  the process never sees an uncaught exception (spec Boundaries: both could fire, but here only the
  errorHandler path does).

**Event extraction:** `InMemoryExporter` stores whole gzipped envelopes, not individual events.
After `await sdk.deliver()`, the E2E decodes **every** `exporter.payloads` entry with
`decodePayload`, flattens `decoded.events`, filters by `kind`. (With default `maxBatchSize` both
events likely land in one envelope, but flattening across all payloads is robust to batch
boundaries.) Assert exactly one `kind === 'log'` and one `kind === 'error'`, then compare their
`context.traceId`.

**`Sdk` exposes no public logger** — the test relies on `console.log` → `ConsoleSource` to produce
the log half, and `errorHandler` → `captureException` for the error half. Restore `console.log` and
`process.stdout.write` in `afterEach` (mirror `tests/integration/full-log-capture.test.ts`); call
`integration.teardown()` and `await sdk.shutdown()` in cleanup.

### 10. Unit tests register the context manager in `beforeAll`; E2E relies on `createSdk`

**Chosen:** `express-integration.test.ts` constructs `ExpressIntegration` directly (no `createSdk`),
so it registers `context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())` in
`beforeAll` — mirroring `tests/tracing/context-accessor.test.ts` exactly — so `context.with`
propagates and `trace.getSpanContext` reads the opened context inside `next`. The E2E calls
`createSdk`, which already registers the manager (sdk.ts:206), so it needs no separate registration.

## Exact typed interfaces / signatures (final shapes)

### `src/integrations/integration.ts` (NEW)

```ts
import { Sdk } from '../sdk';

export interface Integration {
  readonly name: string;
  setup(sdk: Sdk): void;
  teardown(): void;
}
```

> Importing `Sdk` here is acyclic: `integrations/*` depends on `sdk.ts`; `sdk.ts` does **not** import
> anything under `integrations/` (verified — Issue 3 does not modify `sdk.ts`). No circular dependency.

### `src/integrations/request-span-context.ts` (NEW)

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

### `src/integrations/express/express-integration.ts` (NEW)

```ts
import { context, trace } from '@opentelemetry/api';
import type { Request, Response, NextFunction, RequestHandler, ErrorRequestHandler } from 'express';
import { guard } from '../../foundation/guard';
import { Randomness } from '../../foundation/randomness';
import { Sdk } from '../../sdk';
import { Integration } from '../integration';
import { createRequestSpanContext } from '../request-span-context';

export class ExpressIntegration implements Integration {
  readonly name = 'express';
  private sdk: Sdk | undefined;

  constructor(private readonly randomness: Randomness) {}

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  middleware(): RequestHandler {
    return (_req: Request, _res: Response, next: NextFunction): void => {
      const ctx = guard(() =>
        trace.setSpanContext(context.active(), createRequestSpanContext(this.randomness))
      );
      if (ctx === undefined) {
        next();
        return;
      }
      context.with(ctx, next);
    };
  }

  errorHandler(): ErrorRequestHandler {
    return (err: unknown, _req: Request, _res: Response, next: NextFunction): void => {
      guard(() => this.sdk?.captureException(err));
      next(err);
    };
  }
}
```

### `src/integrations/express/index.ts` (NEW)

```ts
export { ExpressIntegration } from './express-integration';
```

### `package.json` (MODIFIED)

- `exports`: add the `"./express"` block (Decision 8).
- `peerDependencies`: add `"express": ">=4.0.0"`.
- `peerDependenciesMeta`: add `"express": { "optional": true }`.
- `devDependencies`: add `express`, `@types/express`, `supertest`, `@types/supertest`.

### `tsup.config.ts` (MODIFIED)

```ts
entry: ['src/index.ts', 'src/integrations/express/index.ts'],
```

(Only the Express entry — the nestjs entry is Issue 4.)

### `tests/integrations/integration-contract.test.ts` (NEW — shared suite + ExpressIntegration leg)

```ts
import { Integration } from '../../src/integrations/integration';
import { ExpressIntegration } from '../../src/integrations/express/express-integration';
import { createSdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
import { Sdk } from '../../src/sdk';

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
    // assertions added across Slices 1–2 (see TDD sequence)
  });
}

describe('ExpressIntegration', () => {
  describeIntegrationContract('ExpressIntegration', () => new ExpressIntegration(new FixedRandomness(1)));
});
```

> `describeIntegrationContract` is `export`ed so Issue 4 imports it for `NestIntegration`. The factory
> returns a fresh `Integration` per call. Tests that need a real Sdk build one with `realSdk()`.

### `tests/integrations/express-integration.test.ts` (NEW — unit)

```ts
import express from 'express';
import request from 'supertest';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { ExpressIntegration } from '../../src/integrations/express/express-integration';
import { FixedRandomness } from '../support/fixed-randomness';
// + real Sdk builder (Decision 6) and jest.spyOn(sdk, 'captureException')

beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
});
// assertions drive handlers through a real Express app + supertest (Decision 6); see Slices 3–5
```

### `tests/integration/request-context.test.ts` (NEW — E2E)

```ts
import express from 'express';
import request from 'supertest';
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
// beforeEach/afterEach restore console.log + process.stdout.write; afterEach integration.teardown()
```

## TDD sequence (red → green → refactor; typecheck clean after every slice boundary)

> Determinism: `FakeClock`, `FixedRandomness(1)`, `InMemoryExporter`, fake process ports,
> `supertest` (in-process, no port). No real network, no real timers. `jest.config.cjs` uses
> `roots: ['<rootDir>/tests']` + `testMatch: ['**/*.test.ts']`, so new dirs `tests/integrations/`
> (plural) and the new file under `tests/integration/` (singular) are auto-discovered.
>
> Install the new dev/peer deps **first** (`npm install …`) so `express`/`supertest` resolve — the
> very first RED (which `import`s them) fails on assertion logic, not on a missing module.

---

### Slice 0 — Install deps + scaffold the port and helper (typecheck-clean foundation)

**RED.** Add `tests/integrations/integration-contract.test.ts` with the suite skeleton and the
ExpressIntegration leg (no assertions yet). Run `npx jest tests/integrations` → **fails to compile**:
`src/integrations/integration.ts`, `src/integrations/express/express-integration.ts`,
`src/integrations/request-span-context.ts`, and `express`/`supertest` modules don't exist.

**GREEN.**
1. `npm install --save-dev express @types/express supertest @types/supertest`.
2. `package.json`: add `express` peer dep + `peerDependenciesMeta.express.optional`.
3. Create `src/integrations/integration.ts` (port).
4. Create `src/integrations/request-span-context.ts` (helper).
5. Create `src/integrations/express/express-integration.ts` (full Decision 1–3 shape).
6. Create `src/integrations/express/index.ts` (barrel).
Re-run → suite skeleton compiles and runs (0 assertions pass trivially). `npm run typecheck` clean.

**REFACTOR.** None.

---

### Slice 1 — Contract: `name` non-empty after `setup`; `teardown` then `setup` again works

**RED.** Add inside `describeIntegrationContract`:

```ts
it('exposes a non-empty name after setup(sdk)', () => {
  const integration = factory();
  integration.setup(realSdk());
  expect(integration.name.length).toBeGreaterThan(0);
});

it('can setup again after teardown without throwing', () => {
  const integration = factory();
  integration.setup(realSdk());
  integration.teardown();
  expect(() => integration.setup(realSdk())).not.toThrow();
});
```

Run → **passes** for ExpressIntegration (Slice 0 implemented `setup`/`teardown`/`name`).

**GREEN.** No `src/` change.  **REFACTOR.** None.

---

### Slice 2 — Contract: `teardown()` before `setup()` does not throw

**RED.** Add:

```ts
it('teardown() before setup() does not throw', () => {
  const integration = factory();
  expect(() => integration.teardown()).not.toThrow();
});
```

Run → **passes** (`teardown` just clears an already-`undefined` field).

**GREEN.** No `src/` change.  **REFACTOR.** Confirm the factory returns a fresh integration per call
so the three assertions don't share state.

---

### Slice 3 — Unit: `middleware()` opens an OTel context active inside the route; `next` runs once

**RED.** Create `tests/integrations/express-integration.test.ts` with the context manager registered
in `beforeAll` (Decision 10), then drive `middleware()` through a real one-route app (Decision 6 —
cast-free `req`/`res`, the route captures the active span context into a closure):

```ts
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
```

Run → **passes** (middleware sets the span context, then `context.with(ctx, next)` runs the route
inside it; `getSpanContext` reads the opened context). The route running exactly once is the
cast-free proxy for "`next` called once" (Decision 6); `app.use(middleware())` ahead of a single
route, with `request().get('/')` firing one request, leaves no other path to the route.

**GREEN.** No `src/` change (middleware already implemented in Slice 0).  **REFACTOR.** None.

---

### Slice 4 — Unit: `errorHandler()` calls `sdk.captureException(err)` and propagates `next(err)`

**RED.** Drive `errorHandler()` through a real app whose route throws, with a probing
error-middleware registered **after** `integration.errorHandler()` to capture the propagated `err`
(Decision 6 — cast-free; the probe proves `next(err)` ran):

```ts
it('forwards the thrown error to sdk.captureException and propagates next(err)', async () => {
  const sdk = realSdk();
  const spy = jest.spyOn(sdk, 'captureException');
  const integration = new ExpressIntegration(new FixedRandomness(1));
  integration.setup(sdk);
  const err = new Error('boom');
  let propagated: unknown;

  const app = express();
  app.use(integration.middleware());
  app.get('/', () => { throw err; });
  app.use(integration.errorHandler());
  app.use((e: unknown, _req, res, _next) => { propagated = e; res.status(500).send('handled'); });

  await request(app).get('/');

  expect(spy).toHaveBeenCalledWith(err);
  expect(propagated).toBe(err);
});
```

Run → **passes** (`errorHandler` calls `captureException(err)` then `next(err)`; the probe
middleware receives the same `err`).

**GREEN.** No `src/` change.  **REFACTOR.** None.

---

### Slice 5 — Unit: `errorHandler()` still propagates `next(err)` when `captureException` throws

**RED.** Same app shape, but the spy throws:

```ts
it('propagates next(err) even when captureException throws', async () => {
  const sdk = realSdk();
  jest.spyOn(sdk, 'captureException').mockImplementation(() => { throw new Error('sdk fault'); });
  const integration = new ExpressIntegration(new FixedRandomness(1));
  integration.setup(sdk);
  const err = new Error('boom');
  let propagated: unknown;

  const app = express();
  app.use(integration.middleware());
  app.get('/', () => { throw err; });
  app.use(integration.errorHandler());
  app.use((e: unknown, _req, res, _next) => { propagated = e; res.status(500).send('handled'); });

  const response = await request(app).get('/');

  expect(response.status).toBe(500);
  expect(propagated).toBe(err);
});
```

Run → **passes** (`guard` swallows the SDK fault; `next(err)` runs regardless — Decision 3; the probe
still receives `err` and the final responder returns 500, proving the chain was never broken).

**GREEN.** No `src/` change.  **REFACTOR.** None.

---

### Slice 6 — E2E: one request → log + error share the same traceId (the headline demo)

**RED.** Create `tests/integration/request-context.test.ts`. `decodePayload` returns `unknown`; the
test narrows it cast-free through a declared shape + runtime guards (no `as`):

```ts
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

it('correlates a log and an error from the same request under one traceId', async () => {
  const clock = new FakeClock(1000);
  const exporter = new InMemoryExporter();
  const sdk = createSdk(
    resolveConfig({ dsn: 'https://key@ingest.pentastack.io/1', service: 'checkout', environment: 'test' }),
    { clock, exporter, randomness: new FixedRandomness(1),
      signals: new FakeProcessSignals(), processErrors: new FakeProcessErrors(), processExit: new FakeProcessExit() }
  );
  const integration = new ExpressIntegration(new FixedRandomness(1));
  integration.setup(sdk);

  const app = express();
  app.use(integration.middleware());
  app.get('/', () => { console.log('hello'); throw new Error('boom'); });
  app.use(integration.errorHandler());
  app.use((_e: unknown, _req: express.Request, res: express.Response, _n: express.NextFunction) => {
    res.status(500).send('handled');
  });

  await request(app).get('/');
  await sdk.deliver();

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
  await sdk.shutdown();
});
```

Wrap the file in `beforeEach`/`afterEach` that save and restore `console.log` and
`process.stdout.write` (mirror `full-log-capture.test.ts`).

Run → **passes** once the integration + helper are in place. If it fails, the discriminating signal
is whether `logTrace`/`errTrace` are `undefined` (context not propagating — check the manager is
registered by `createSdk`) vs. unequal (the two emissions ran under different contexts — check both
the `console.log` and the throw happen inside the same `context.with`).

**GREEN.** No `src/` change (Slices 0–5 built everything). If the `DecodedEnvelope` shape + guard are
reused by Issue 4's E2E, lift them into `tests/support/decoded-envelope.ts` (test support only).

**REFACTOR.** None on `src/`. Consolidate the `realSdk`/decode helpers into `tests/support/` if reused.

---

### Slice 7 — Build wiring + full regression gate

**RED/GREEN.**
1. `package.json`: add the `"./express"` `exports` block (Decision 8).
2. `tsup.config.ts`: add `'src/integrations/express/index.ts'` to `entry`.
3. `npm run build` → confirm `dist/integrations/express/index.{js,cjs,d.ts}` emitted; adjust the
   `exports` paths if tsup's output layout differs.
4. Smoke-resolve the subpath: a throwaway `node -e "require('@pentastack/sdk/express')"` (CJS) and
   an ESM import resolve and expose `ExpressIntegration`. (Or assert via a build-output check.)

**Regression gate (not a new test):** `npm run typecheck` then `npm test`. All Phase 1–5 tests pass
unchanged — Issue 3 adds files and touches only `package.json`/`tsup.config.ts`, never existing
`src/` modules, so no `toEqual` envelopes shift. Spot-confirm `tests/integration/full-log-capture.test.ts`
and `tests/processing/context-enricher.test.ts` still pass.

## File list

### New files

| Path | Contents |
|---|---|
| `src/integrations/integration.ts` | `Integration` port — `name`, `setup(sdk)`, `teardown()` |
| `src/integrations/request-span-context.ts` | `createRequestSpanContext(randomness)` — W3C `SpanContext` |
| `src/integrations/express/express-integration.ts` | `ExpressIntegration implements Integration` — `middleware()` + `errorHandler()`, guarded |
| `src/integrations/express/index.ts` | subpath barrel `@pentastack/sdk/express` |
| `tests/integrations/integration-contract.test.ts` | exported `describeIntegrationContract` + ExpressIntegration leg (Slices 1–2) |
| `tests/integrations/express-integration.test.ts` | unit: middleware opens context, errorHandler forwards + next (Slices 3–5) |
| `tests/integration/request-context.test.ts` | E2E: real Express → same traceId (Slice 6) |
| `tests/support/decoded-envelope.ts` (only if Issue 4 reuses it) | typed envelope shape + guard for cast-free decode (Slice 6 GREEN); inline in the E2E file otherwise |

### Modified files

| Path | Change |
|---|---|
| `package.json` | `exports` += `"./express"`; `peerDependencies` += `express >=4.0.0`; `peerDependenciesMeta.express.optional`; `devDependencies` += `express`, `@types/express`, `supertest`, `@types/supertest` |
| `tsup.config.ts` | `entry` += `'src/integrations/express/index.ts'` |

### Explicitly NOT touched

`src/sdk.ts` (no integration registry / auto-teardown — README convention 4); any `nestjs/*`
(Issue 4); any existing `src/` module or existing `tests/*` `toEqual` fixture.

## Acceptance gate

Run, in order; all must pass:

```
npm install --save-dev express @types/express supertest @types/supertest
npm run typecheck                                  # tsc --noEmit — no any/as, port + integration typed
npm test                                           # jest — full Phase 1–5 suite + new contract/unit/E2E specs
npm run build                                      # tsup — ESM + CJS + .d.ts; emits dist/integrations/express/index.*
```

Then verify the subpath resolves against the build output:

```
node -e "const m = require('@pentastack/sdk/express'); if (typeof m.ExpressIntegration !== 'function') process.exit(1)"
```

Targeted runs used while developing:

```
npx jest tests/integrations/integration-contract.test.ts    # Slices 1–2 — Integration contract (ExpressIntegration)
npx jest tests/integrations/express-integration.test.ts     # Slices 3–5 — middleware + errorHandler
npx jest tests/integration/request-context.test.ts          # Slice 6 — E2E same-traceId headline demo
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `integration.ts` exports `Integration` with `name`/`setup`/`teardown` | Slice 0 + Decision 1 shape |
| `request-span-context.ts` exports `createRequestSpanContext`; traceId 32 hex, spanId 16 hex | Slice 0 + Slice 3/6 regex assertions + Decision 4 |
| `ExpressIntegration.middleware()` opens an OTel context so a span context is active inside the handler — spec #6 | Slice 3 (`trace.getSpanContext(context.active())` inside `next`) |
| `ExpressIntegration.errorHandler()` calls `sdk.captureException(err)` and always `next(err)` — spec #6 | Slices 4 + 5 (incl. throwing-captureException case) |
| `describeIntegrationContract` passes for `ExpressIntegration` — spec #5 | Slices 1–2 |
| E2E `log.context.traceId === error.context.traceId`, both `/^[a-f0-9]{32}$/`, non-zero — spec #8 | Slice 6 |
| `@pentastack/sdk/express` subpath resolves and re-exports `ExpressIntegration` — spec #10 | Slice 7 (`exports` map + build + node resolve smoke) + Decision 8 |
| `npm run build` / `npm run typecheck` clean (incl. new entry) — spec #1 | Acceptance gate |
| All Phase 1–4(–5) tests pass unchanged — spec #9 | Slice 7 regression gate (no existing `src`/fixture touched) |
| Strongly typed (no `any`/`as`), no comments, one thing per file | Decisions 5, 6 (real Sdk + spy, type-only express import); all files reviewed vs CLAUDE.md |

> **Doc-sync notes (flag, do not act here):**
> 1. Spec §Code Style `ExpressIntegration` snippet shows `setup(sdk, randomness)`; this issue ships
>    `setup(sdk)` + constructor-injected `Randomness` (README convention 3, Open Question #3 option A).
> 2. Spec §Project Structure lists `sdk.ts` gaining "integrations teardown in Lifecycle"; no such
>    wiring is built — integrations are wired and torn down explicitly by the user (README convention 4).
> 3. `ARCHITECTURE.md` §8 `Integration` diagram — confirm it matches `setup(sdk): void`; note any drift.
> Record all three at the Phase 5 doc-sync step.

## Review Order

Read the change top-to-bottom (port → helper → adapter → barrel → build wiring → test doubles → suites):

1. `src/integrations/integration.ts` — the `Integration` port every adapter implements
2. `src/integrations/request-span-context.ts` — shared W3C `SpanContext` generator
3. `src/integrations/express/express-integration.ts` — `ExpressIntegration`: guarded middleware + errorHandler
4. `src/integrations/express/index.ts` — subpath barrel re-exporting `ExpressIntegration`
5. `package.json` — `"./express"` export, `express` peer dep, test dev deps
6. `tsup.config.ts` — Express entry point for dual ESM+CJS emit
7. `tests/integrations/integration-contract.test.ts` — `describeIntegrationContract` + ExpressIntegration leg
8. `tests/integrations/express-integration.test.ts` — middleware opens context; errorHandler forwards + always next
9. `tests/integration/request-context.test.ts` — E2E: one request → log + error share one traceId
