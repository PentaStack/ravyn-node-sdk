# Plan: Issue 2 — `ContextEnricher` + Pipeline wiring

> Slice of [`../specs/phase-5-request-context.md`](../specs/phase-5-request-context.md).
> Issue: [`../issues/02-context-enricher.md`](../issues/02-context-enricher.md). Locked
> conventions: [`../issues/README.md`](../issues/README.md). Contract:
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §10 (processing layer), §12 (tracing),
> §18 (testing). Builds on Issue 1
> ([`./issue-01-otel-context-foundation-plan.md`](./issue-01-otel-context-foundation-plan.md)).
> **Closes spec criterion #4** (`ContextEnricher` stamps config + active span onto every event).

## Context

Issue 1 is committed and on disk. `ContextEnricher` is the first real `Processor`; it slots into
the currently-empty `Pipeline` that `createSdk` builds. The relevant slice of the codebase Issue 2
builds on:

```
src/
  processing/
    processor.ts           # Processor { process(event): TelemetryEvent | null }
    pipeline.ts            # Pipeline { run(event): TelemetryEvent | null } — runs processors in order
    context-enricher.ts    # does NOT exist yet  (NEW)
  model/
    telemetry-event.ts     # TelemetryEvent { kind; timestamp; context }
    event-context.ts       # EventContext { service; environment; release?; traceId?; spanId? }
    log-record.ts          # LogRecord extends TelemetryEvent { kind:'log'; source; message; attributes? }
    error-event.ts         # ErrorEvent extends TelemetryEvent { kind:'error'; name; message; stack; fatal }
  tracing/
    context-accessor.ts    # ContextAccessor (Issue 1) — getSpanContext(): {traceId;spanId} | undefined
  config/
    config.ts              # SdkConfig { dsn; service; environment; release?; enabled; debug; transport }
  sdk.ts                   # createSdk builds `new Pipeline([])` (empty) and registers the OTel manager
tests/
  processing/              # does NOT exist yet  (NEW — auto-discovered by jest, see note)
  support/
    fake-sink.ts           # FakeSink implements Sink — the style template for test doubles
    fake-clock.ts          # FakeClock implements Clock
  tracing/
    context-accessor.test.ts            # OTel-context test pattern (context.with + trace.setSpanContext)
    create-sdk-context-manager.test.ts  # proves createSdk registers AsyncLocalStorageContextManager
```

Exact current shapes (verbatim, read from disk):

```ts
// src/processing/processor.ts
import { TelemetryEvent } from '../model/telemetry-event';
export interface Processor {
  process(event: TelemetryEvent): TelemetryEvent | null;
}
```

```ts
// src/processing/pipeline.ts
import { TelemetryEvent } from '../model/telemetry-event';
import { Processor } from './processor';
export class Pipeline {
  constructor(private readonly processors: Processor[]) {}
  run(event: TelemetryEvent): TelemetryEvent | null {
    let current: TelemetryEvent | null = event;
    for (const processor of this.processors) {
      if (current === null) {
        return null;
      }
      current = processor.process(current);
    }
    return current;
  }
}
```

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
// src/model/event-context.ts  (Issue 1 extended it with traceId?/spanId?/release?)
export interface EventContext {
  service: string;
  environment: string;
  release?: string;
  traceId?: string;
  spanId?: string;
}
```

```ts
// src/tracing/context-accessor.ts  (Issue 1 — the injected collaborator)
import { context, trace, isValidSpanId, isValidTraceId } from '@opentelemetry/api';
export class ContextAccessor {
  getSpanContext(): { traceId: string; spanId: string } | undefined {
    const spanContext = trace.getSpanContext(context.active());
    if (
      spanContext === undefined ||
      !isValidTraceId(spanContext.traceId) ||
      !isValidSpanId(spanContext.spanId)
    ) {
      return undefined;
    }
    return { traceId: spanContext.traceId, spanId: spanContext.spanId };
  }
}
```

**The `createSdk` lines Issue 2 touches** (`src/sdk.ts`, verbatim):

```ts
const pipeline = new Pipeline([]);                                                   // line 193
const context: EventContext = { service: config.service, environment: config.environment }; // line 194
const sdk = new Sdk(pipeline, dispatcher, diagnostics, clock, context);              // line 195
// ...
otelContext.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); // line 197 — Issue 1, untouched
```

**Toolchain facts that shape this plan** (`tsconfig.json`): `strict: true`,
`noUncheckedIndexedAccess: true`, **`exactOptionalPropertyTypes` is not set**. So conditional-spread
(`...(release !== undefined && { release })`) produces a value with the key either present or
**entirely absent** — never `release: undefined` — and that is assignable to the optional
`EventContext` fields without any `as`. `jest.config.cjs` uses `roots: ['<rootDir>/tests']` +
`testMatch: ['**/*.test.ts']` — a broad glob that auto-discovers the net-new `tests/processing/`
directory; no config change is required.

**`Object.freeze` precedent under this exact tsconfig:** `ConsoleSource.toLogRecord` already does
`return Object.freeze({ ... })` typed as `LogRecord`, and `StdoutSource.toLogRecord` likewise.
`Readonly<T>` is assignable to `T`, so a frozen object returned as `TelemetryEvent` / annotated as
`EventContext` compiles clean with zero `as`. The enricher follows the same precedent.

## What this issue ships (and deliberately does not)

Ships one runtime class, one composition-root edit, and one test file:

1. `src/processing/context-enricher.ts` — `ContextEnricher implements Processor`. Rebuilds each
   event's `context` from authoritative config (`service`/`environment`, plus `release` when set)
   and the active OTel span (`traceId`/`spanId` when present); returns a new frozen event; never
   drops an event.
2. `src/sdk.ts` — `createSdk` constructs `new ContextAccessor()` and `new ContextEnricher(...)`,
   and changes `new Pipeline([])` to `new Pipeline([contextEnricher])`.
3. `tests/processing/context-enricher.test.ts` — unit tests using a **structural fake**
   `ContextAccessor`.

Deliberately **out of scope for Issue 2** (locked by spec / README — later Phase-5 issues):

- **`Integration` port (`src/integrations/integration.ts`)** — Issue 3.
- **`ExpressIntegration` + `src/integrations/express/index.ts` + `createRequestSpanContext`** —
  Issue 3. The E2E `tests/integration/request-context.test.ts` (real Express → same `traceId`) is
  Issue 3's deliverable, not this one.
- **`NestIntegration` / `PentastackModule` / `@pentastack/sdk/nestjs`** — Issue 4.
- **`Randomness.bytes(n)`** — already landed in Issue 1; not touched here (the enricher needs no
  randomness — it only *reads* an existing span context, never generates one).
- **Removing the per-source `context: { service, environment }`** — the issue explicitly defers
  this ("a separate concern; Phase 5 leaves source construction unchanged; over-writing is safe").
  The enricher overwrites `context` entirely, so the per-source seed is harmless and stays.
- **`LevelFilter` / `RateSampler` / `PiiRedactor`** — Phase 8. The pipeline stays single-processor.

> **Doc-vs-code note (flag at doc-sync time, do not act on it here).**
> `ARCHITECTURE.md` §10 draws the pipeline as `ContextEnricher → PiiRedactor → LevelFilter →
> RateSampler`. Phase 5 lands only the first stage; the remaining three are Phase 8. This is a
> *known, sequenced* divergence tracked by the phase plan — do not pull Phase-8 processors forward
> to "match the diagram." Note the incremental rollout in §10 at the Phase-5 doc-sync step.

## Key design decisions

### 1. `process` returns `TelemetryEvent` (narrower than the port's `TelemetryEvent | null`)

**Chosen:** `process(event: TelemetryEvent): TelemetryEvent`. The `Processor` port declares
`process(event): TelemetryEvent | null`; a method that always returns a non-null `TelemetryEvent`
is a valid implementation (covariant return type — `TelemetryEvent` is assignable to
`TelemetryEvent | null`). **The narrower return type is how "ContextEnricher never drops events" is
encoded in the type itself** — the compiler proves the no-drop guarantee, not just a test.

**Rejected — declare the return as `TelemetryEvent | null` (mirroring the port literally):** would
permit a future edit to return `null` without a type error, silently defeating the no-drop
invariant. The enricher's whole contract is "enrich, never filter"; the type should say so.

### 2. The entire `context` is rebuilt from config + accessor — never merged with `event.context`

**Chosen:** the new context is built fresh: `{ service: this.service, environment: this.environment,
...(release), ...(span) }`. It does **not** spread `...event.context`.

**Rejected — `context: { ...event.context, service: this.service, ... }` (merge):** config is
**authoritative** (issue + spec §Code Style: "Config values are always authoritative for
`service`/`environment`/`release`"). Merging would let a source-supplied stale `traceId`,
`release`, or any other key leak through into the delivered event. A request that crosses async
boundaries must never carry a *previous* request's leftover trace fields. Rebuilding from scratch
guarantees the output context contains exactly: the two config-mandated fields, `release` iff
configured, and `traceId`/`spanId` iff a span is currently active — nothing else. (This decision is
exercised by Slice 4, which feeds a *conflicting* input context and asserts it is discarded.)

### 3. "Omit when undefined" via conditional spread — the key is absent, not set to `undefined`

**Chosen:** `...(this.release !== undefined && { release: this.release })` and
`...(span !== undefined && { traceId: span.traceId, spanId: span.spanId })`.

`false && {...}` evaluates to `false`; spreading `false` (or any non-object primitive) contributes
**no keys**. So when `release` is `undefined`, the output context has **no `release` key at all** —
not `release: undefined`. Same for `traceId`/`spanId` outside a request scope.

**Rejected — `release: this.release` (unconditional):** with `exactOptionalPropertyTypes` off this
compiles, but it sets `release: undefined` on the output object. That makes `'release' in context`
true and breaks the exact-structural `toEqual` regression assertions in the existing integration
tests (`log-line`, `flush`, `interval-flush`, `shutdown-flush` all assert
`context: { service, environment }` with **no** other keys — see the Regression slice). The
conditional spread is precisely what keeps those green. **This is the load-bearing design choice of
the issue**, and the tests in Slice 3 assert key *absence* (`'release' in context === false`) to
prove it.

### 4. `ContextAccessor` injected as the concrete class — no separate port interface

**Chosen:** constructor parameter typed `accessor: ContextAccessor` (the concrete Issue-1 class).
Tests inject a **structural fake** typed at the annotation site:
`const accessor: ContextAccessor = { getSpanContext: () => undefined }`.

`ContextAccessor` has a single public method `getSpanContext()` and **no private members**, so a
plain object literal is structurally assignable to it. Annotating the literal (not `as`-casting it)
keeps the assignment **checked** by the compiler and `as`-free — that is *why* no separate
`interface` file is needed (spec §"Structurally fakeable for tests — no separate interface file
needed", README locked convention 1).

**Rejected — extract a `SpanContextReader` interface and depend on it:** premature abstraction for a
one-method, no-private-state class that is already structurally fakeable. Adds a file and an
indirection the zero-tolerance "one thing per file / no speculative abstraction" rules disfavor when
the concrete type is itself the contract. Program-to-ports (principle 4) is satisfied: the enricher
depends on the *shape* `getSpanContext()`, injected via constructor (principle 3), and the test
substitutes a different shape-compatible object — exactly what a port buys, without the extra file.

### 5. Both the outer event and the inner context are frozen (immutability at rest, principle 5)

**Chosen:** `Object.freeze({ ...event, context: Object.freeze({ ... }) })`. The inner
`Object.freeze` runs first (it is the argument to the outer), so both objects are frozen on return.

**Rejected — freeze only the outer event:** a shallow freeze leaves `context` mutable; a downstream
processor (Phase 8) or exporter could mutate trace fields in place, violating principle 5
("processors return new events, never mutate in place"). Freezing both is cheap and matches the
existing `toLogRecord` precedent (single-level freeze there because those records have no nested
object the source owns; here `context` is a fresh nested object the enricher owns, so it freezes it
too).

### 6. `createSdk` wiring — minimal, no forward reference, manager registration untouched

**Chosen:** at the current `new Pipeline([])` site (line 193), construct the accessor and enricher
first, then pass `[contextEnricher]`:

```ts
const contextAccessor = new ContextAccessor();
const contextEnricher = new ContextEnricher(
  contextAccessor,
  config.service,
  config.environment,
  config.release
);
const pipeline = new Pipeline([contextEnricher]);
```

- The enricher needs **no `sdk` reference** (it reads config + the global OTel context only), so it
  can be built before `sdk` — no forward-reference, no `bindX` ceremony.
- `config.release` is passed straight through; it is `string | undefined`, matching the constructor
  parameter exactly.
- **The `AsyncLocalStorageContextManager` registration (line 197) is already done by Issue 1 — do
  not add or move it.** The enricher relies on it being active so `getSpanContext()` reads the
  request's span, but registration is Issue 1's responsibility and is already wired.
- **The `Sdk`'s internal `context` seed (lines 194–195/ctor field) stays `{ service, environment }`.**
  The enricher is authoritative downstream and overwrites `context` for every event that flows
  through `emit() → pipeline.run()`. Leaving the seed is the minimal correct change; `captureException`
  and `GlobalErrorHooks` still build their `ErrorEvent` with that seed context, and the enricher
  re-stamps it in the pipeline. (Removing the seed is out of scope — "separate concern," per the
  issue.)

**Rejected — inject the enricher into `Sdk` and let `Sdk` own the accessor:** `Sdk` already takes a
fully-built `Pipeline` via constructor (DI principle 3); the composition root (`createSdk`) is the
only place wiring happens. Putting `new ContextAccessor()` inside `Sdk` would `new` a collaborator
in business logic — banned. Build both in `createSdk`, hand `Sdk` the assembled pipeline.

## Exact typed interfaces / signatures (final shapes)

### `src/processing/context-enricher.ts` (NEW)

```ts
import { ContextAccessor } from '../tracing/context-accessor';
import { TelemetryEvent } from '../model/telemetry-event';
import { Processor } from './processor';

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

(`implements Processor` is satisfied by the narrower `TelemetryEvent` return — Decision 1. No `any`,
no `as`, no comments, one class per file.)

### `src/sdk.ts` (MODIFIED — wire the enricher as the only processor)

```ts
import { ContextAccessor } from './tracing/context-accessor';   // add to import block
import { ContextEnricher } from './processing/context-enricher'; // add to import block
// ...
// REPLACE the single line  `const pipeline = new Pipeline([]);`  with:
const contextAccessor = new ContextAccessor();
const contextEnricher = new ContextEnricher(
  contextAccessor,
  config.service,
  config.environment,
  config.release
);
const pipeline = new Pipeline([contextEnricher]);
```

Nothing else in `createSdk` changes. The `EventContext` seed (`const context = { service, environment }`),
the `Sdk` construction, and the manager registration (line 197) are all untouched.

### `tests/processing/context-enricher.test.ts` (NEW) — unit tests (see Slices 1–5)

Structural fakes (annotated, not cast):

```ts
import { ContextAccessor } from '../../src/tracing/context-accessor';

const noSpan: ContextAccessor = { getSpanContext: () => undefined };
const withSpan: ContextAccessor = {
  getSpanContext: () => ({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) }),
};
```

A minimal input-event helper (a `LogRecord`-shaped `TelemetryEvent`) used by the slices:

```ts
import { TelemetryEvent } from '../../src/model/telemetry-event';

function inputEvent(): TelemetryEvent {
  return {
    kind: 'log',
    timestamp: 42,
    context: { service: 'from-source', environment: 'from-source' },
  };
}
```

## TDD sequence (red → green → refactor; typecheck clean at every slice boundary)

> Determinism note: the enricher touches no time, no randomness, no network, no process state. Its
> only collaborator is the injected `ContextAccessor`, replaced by a plain-object fake — **no
> `FakeClock`, no OTel context setup, no `context.with(...)` is needed in these unit tests** (the
> fake decides what `getSpanContext()` returns). The OTel-context-propagation path is proven by
> Issue 1's `context-accessor.test.ts` and exercised end-to-end in Issue 3's E2E test.
>
> Jest-config note: `tests/processing/` is a net-new directory; `jest.config.cjs`'s broad
> `testMatch: ['**/*.test.ts']` glob auto-discovers it. No config change. `npx jest
> tests/processing/context-enricher.test.ts` will match (not silently no-op).

---

### Slice 1 — stamps `service`/`environment` from config; carries through non-context fields; never null

**RED.** Create `tests/processing/context-enricher.test.ts`:

```ts
it('stamps service/environment from config and preserves the other event fields', () => {
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(inputEvent());

  expect(result).not.toBeNull();
  expect(result.kind).toBe('log');
  expect(result.timestamp).toBe(42);
  expect(result.context).toEqual({ service: 'checkout', environment: 'prod' });
});
```

`result.context` uses `toEqual` (exact structural match) — it must be **exactly**
`{ service, environment }` with no `release`/`traceId`/`spanId` keys (the `noSpan` fake + `undefined`
release). Asserting `kind`/`timestamp` guards against an impl that forgets `...event` and returns
only `{ context }`.

Run `npx jest tests/processing/context-enricher.test.ts` → **fails to compile**:
`src/processing/context-enricher.ts` does not exist.

**GREEN.** Create `src/processing/context-enricher.ts` with the final shape above. Re-run →
**passes**.

**REFACTOR.** None — the class is the spec snippet; one method, one responsibility.

---

### Slice 2 — includes `release` when it is a non-undefined string

**RED.** Add:

```ts
it('includes release when configured', () => {
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', '1.2.3');

  const result = enricher.process(inputEvent());

  expect(result.context).toEqual({ service: 'checkout', environment: 'prod', release: '1.2.3' });
});
```

Run → passes with the Slice 1 implementation (the conditional spread includes `release` when set).

**GREEN.** No change. **REFACTOR.** None.

---

### Slice 3 — omits `release` AND `traceId`/`spanId` entirely when absent (key absence, not undefined)

This is the slice that proves the conditional-spread design (Decision 3) — and protects the
existing integration tests' exact-structural assertions.

**RED.** Add:

```ts
it('omits release entirely when undefined (the key is absent, not set to undefined)', () => {
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(inputEvent());

  expect('release' in result.context).toBe(false);
});

it('omits traceId and spanId entirely when no span context is active', () => {
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(inputEvent());

  expect('traceId' in result.context).toBe(false);
  expect('spanId' in result.context).toBe(false);
});
```

`'release' in result.context` (not `result.context.release === undefined`) is the **distinguishing**
assertion: it fails if the key exists set to `undefined`, and only passes when the conditional spread
omitted it. This is the test that separates `...(release !== undefined && { release })` from a naive
`release: this.release`.

Run → passes with the Slice 1 implementation. (To *see RED first*: temporarily change the impl to
unconditional `release: this.release` / `traceId: span?.traceId`; observe `'release' in ...` /
`'traceId' in ...` become true and the assertions fail; restore the conditional spread.)

**GREEN.** No change. **REFACTOR.** None.

---

### Slice 4 — config overrides a conflicting input context; stale trace fields are discarded

Proves Decision 2 (full rebuild, not merge). Without a *conflicting* input, a merge-vs-overwrite bug
is invisible.

**RED.** Add:

```ts
it('overrides a conflicting input context with config and discards stale fields', () => {
  const stale: TelemetryEvent = {
    kind: 'log',
    timestamp: 7,
    context: { service: 'from-source', environment: 'from-source', traceId: 'stale'.padEnd(32, '0') },
  };
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(stale);

  expect(result.context).toEqual({ service: 'checkout', environment: 'prod' });
  expect('traceId' in result.context).toBe(false);
});
```

The input carries `service: 'from-source'` and a stale `traceId`; the enricher is configured with
different values and a `noSpan` accessor. The output must be **exactly** `{ service: 'checkout',
environment: 'prod' }` — proving config wins (override) and the stale `traceId` is dropped (no merge).

Run → passes with the Slice 1 implementation (it rebuilds `context` and never spreads
`...event.context`).

**GREEN.** No change. **REFACTOR.** None.

---

### Slice 5 — stamps `traceId`/`spanId` from the accessor; returns a new frozen, frozen-context object

**RED.** Add:

```ts
it('stamps traceId/spanId when the accessor returns a span context', () => {
  const enricher = new ContextEnricher(withSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(inputEvent());

  expect(result.context).toEqual({
    service: 'checkout',
    environment: 'prod',
    traceId: 'a'.repeat(32),
    spanId: 'b'.repeat(16),
  });
});

it('returns a new frozen event with a frozen context', () => {
  const enricher = new ContextEnricher(withSpan, 'checkout', 'prod', '1.2.3');
  const input = inputEvent();

  const result = enricher.process(input);

  expect(result).not.toBe(input);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.context)).toBe(true);
});
```

Run → passes with the Slice 1 implementation (the `withSpan` fake drives the `span !== undefined`
branch; double `Object.freeze` makes both objects frozen; spreading `input` into a fresh literal
makes `result !== input`).

**GREEN.** No change. **REFACTOR.** None — all behavior is covered by the single
`process` method; nothing to extract.

---

### Slice 6 — `createSdk` wires `ContextEnricher` as the first (only) processor

**RED → GREEN (wiring).** Edit `src/sdk.ts` per the `## Exact typed interfaces` `src/sdk.ts` block:
add the two imports, replace `const pipeline = new Pipeline([])` with the accessor + enricher
construction + `new Pipeline([contextEnricher])`. There is no dedicated unit test for the wiring
itself (it is composition, asserted indirectly by the regression slice below — every existing
integration event now flows through the enricher and still produces the expected context). Run
`npm run typecheck` → clean (`config.release` is `string | undefined`, matching the parameter).

**Verify:** `npm run typecheck` clean; `npx jest tests/processing/context-enricher.test.ts` green.

---

### Slice 7 — Regression gate: the enricher in the pipeline does not perturb any Phase 1-4 event

Not a new test — a verification slice. With the enricher wired, **every** event the existing
integration tests produce now flows through `ContextEnricher.process`. Those tests configure
`service: 'checkout'`/`environment: 'test'` (or the resolveConfig default), **no `release`**, and run
**outside any active span** (no `context.with(...)` wrapping → the global manager returns
root/invalid context → `getSpanContext()` returns `undefined`). So the enricher rebuilds **exactly**
`{ service, environment }` — byte-identical to what the sources already seed. The exact-structural
`toEqual` assertions stay green **because of the conditional spread** (Decision 3): no
`release`/`traceId`/`spanId` keys are added.

**Verify (enumerated — confirmed by reading these files):**

- `tests/integration/log-line.test.ts` — two `toEqual` envelopes assert
  `context: { service: 'checkout', environment: 'test' }` (no extra keys). Pass unchanged.
- `tests/integration/flush.test.ts` — `toEqual` envelope asserts the same context shape. Pass
  unchanged. (Its `release`-named locals are an unrelated `releaseExport` test latch, **not** an
  SDK `release` config — confirmed; no integration test sets `config.release`.)
- `tests/integration/interval-flush.test.ts` — `toEqual` envelope, same context shape. Pass
  unchanged.
- `tests/integration/shutdown-flush.test.ts` — `toEqual` envelope(s), same context shape. Pass
  unchanged.
- `tests/integration/structured-wiring.test.ts`, `tests/integration/capture-exception.test.ts` —
  use `toMatchObject` (partial), unaffected regardless.
- `tests/integration/full-log-capture.test.ts`, `uncaught-exception`, `unhandled-rejection`,
  `fault-isolation`, `flaky-delivery`, `lifecycle`, `shutdown`, `write-guard` — context unchanged
  (no `release`, no active span); pass unchanged.

If any of the exact-`toEqual` tests breaks, the field was added wrong (likely `release`/`traceId`/
`spanId` emitted as `undefined` instead of omitted) — fix the conditional spread, do **not** edit
the integration tests.

**Verify:** `npm run typecheck` then `npm test` then `npm run build`. All green, zero edits to any
pre-existing test file.

## File list

### New files

| Path | Contents |
|---|---|
| `src/processing/context-enricher.ts` | `ContextEnricher implements Processor` — rebuilds frozen `context` from config + injected `ContextAccessor`; conditional `release`/`traceId`/`spanId`; returns new frozen event; never null |
| `tests/processing/context-enricher.test.ts` | Slices 1–5 — service/environment stamping + field carry-through, `release` present, `release`/`traceId`/`spanId` absent (key-absence), config-overrides-conflicting-context, span stamping, new-frozen-event-with-frozen-context |

### Modified files

| Path | Change |
|---|---|
| `src/sdk.ts` | Import `ContextAccessor` + `ContextEnricher`; replace `new Pipeline([])` with `new ContextAccessor()` + `new ContextEnricher(accessor, config.service, config.environment, config.release)` + `new Pipeline([contextEnricher])`. Manager registration (line 197) and the `Sdk` `context` seed untouched. |

### Untouched (explicitly verified, not edited)

- `src/processing/processor.ts`, `src/processing/pipeline.ts` — consumed as-is; the enricher
  implements `Processor` (narrower return) and is run by the existing `Pipeline`.
- `src/tracing/context-accessor.ts`, `src/model/event-context.ts`, `src/config/config.ts` — Issue 1
  shapes consumed unchanged.
- All `tests/integration/*` — exact-`toEqual` envelopes stay green because the enriched context is
  byte-identical (no `release`, no active span → conditional spread omits the optional keys).
- `tests/support/*` — `FakeSink`, `FakeClock`, `TestDiagnostics`, `FakeProcessSignals/Errors/Exit`,
  `InMemoryExporter`, `decodePayload` consumed as-is.

## Acceptance gate

Run, in order; all must pass with no edits to any pre-existing file:

```
npm run typecheck      # tsc --noEmit — ContextEnricher compiles; narrower return satisfies Processor; config.release threads; zero any/as
npm test               # jest — full suite green (Phase 1-4 regression gate + new slices)
npm run build          # tsup — ESM + CJS + .d.ts clean; ContextEnricher imports no peer dep
```

Targeted runs used while developing:

```
npx jest tests/processing/context-enricher.test.ts   # Slices 1–5 — enrichment behavior
npx jest tests/integration                           # Slice 7 — Phase 1-4 regression (context unchanged)
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `src/processing/context-enricher.ts` exports `ContextEnricher implements Processor` | Final shape + Slice 1 (compiles `implements Processor`) + Decision 1 (narrower return is valid) |
| `process` returns a new frozen event with `context.service`/`context.environment` from config | Slice 1 (service/environment) + Slice 5 (new frozen event, frozen context) + Decision 5 |
| Includes `context.release` when a non-undefined string; omits the field when `undefined` | Slice 2 (present) + Slice 3 (`'release' in context === false`) + Decision 3 |
| Includes `context.traceId`/`context.spanId` when accessor returns non-null; omits both when `undefined` (fake `ContextAccessor`) | Slice 5 (span present) + Slice 3 (both absent) + Decision 4 (structural fake) |
| `ContextEnricher` never returns `null` — always passes the event through | Decision 1 (return type `TelemetryEvent`, compiler-enforced) + Slice 1 (`not.toBeNull`) |
| Config is authoritative — overrides a conflicting input context, discards stale trace fields | Slice 4 + Decision 2 (full rebuild, not merge) |
| `createSdk` wires `ContextEnricher` as the first processor in `Pipeline` | Slice 6 + `src/sdk.ts` edit (`new Pipeline([contextEnricher])`) + Decision 6 |
| All Phase 1-4 integration tests pass with the enricher in the pipeline (values already present, now from enricher) | Slice 7 (enumerated regression gate) + Decision 3 (conditional spread keeps exact-`toEqual` envelopes byte-identical) |
| `npm run build` + `npm run typecheck` clean | Acceptance gate; enricher imports no peer dep |
| All Phase 1-4 tests pass unchanged | Slice 7 + `npm test` |
| Strongly typed (no `any`/`as`), no comments, one thing per file | Both files reviewed against CLAUDE.md; structural fake annotated (not cast); freeze typed via `Readonly<T>`-assignable-to-`T` precedent |

## Review Order

Read the change top-to-bottom (leaf processor → composition root → its tests):

1. `src/processing/context-enricher.ts` — `ContextEnricher`: rebuilds frozen `context` from config
   + injected `ContextAccessor`; conditional `release`/`traceId`/`spanId`; narrower non-null return
2. `src/sdk.ts` — `createSdk` constructs `ContextAccessor` + `ContextEnricher` and passes
   `[contextEnricher]` to `Pipeline` (manager registration + `context` seed unchanged)
3. `tests/processing/context-enricher.test.ts` — proves service/environment stamping + field
   carry-through, `release` present/absent (key-absence), config overrides a conflicting context,
   span stamping, and a new frozen event with a frozen context
