# Plan: Issue 1 — OTel context foundation (deps, `Randomness.bytes`, model/config ext., ALS context manager, `ContextAccessor`)

> Slice of [`../specs/phase-5-request-context.md`](../specs/phase-5-request-context.md).
> Issue: [`../issues/01-otel-context-foundation.md`](../issues/01-otel-context-foundation.md).
> Locked conventions: [`../issues/README.md`](../issues/README.md). Contract:
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §10 (processing), §12 (OTel
> integration), §18 (testing).

## Context

Phase 4 is committed. Phase 5 correlates every log/error to its originating request. Issue 1
is the **plumbing only**: the OTel dependencies, the `AsyncLocalStorage`-backed context
manager registration, the `Randomness.bytes` extension, the optional model/config fields, and
the `ContextAccessor` reader. No `Processor`, no `Integration`, no HTTP, no E2E.

The relevant slice of the codebase Issue 1 builds on:

```
src/
  config/
    options.ts             # SdkOptions { dsn; service?; environment?; enabled?; debug?; transport? }
    config.ts              # SdkConfig  { dsn; service; environment; enabled; debug; transport }
    resolve-config.ts      # resolveConfig(options): SdkConfig — frozen
  model/
    event-context.ts       # EventContext { service; environment }
  foundation/
    randomness.ts          # Randomness { next(): number }
    system-randomness.ts   # SystemRandomness implements Randomness — Math.random()
  tracing/                 # does NOT exist yet
  sdk.ts                   # createSdk(config, deps): Sdk — composition root
tests/
  support/
    fake-clock.ts          # FakeClock implements Clock — style template for fakes
    fixed-randomness.ts    # FixedRandomness implements Randomness — class, MUST gain bytes()
    fake-diagnostics.ts    # Diagnostics double
    fake-process-*.ts      # injectable process-port doubles for createSdk
```

Exact current shapes (verbatim):

```ts
// src/model/event-context.ts
export interface EventContext {
  service: string;
  environment: string;
}
```

```ts
// src/config/config.ts
import { Dsn } from './dsn';
import { TransportConfig } from './transport-config';

export interface SdkConfig {
  dsn: Dsn;
  service: string;
  environment: string;
  enabled: boolean;
  debug: boolean;
  transport: TransportConfig;
}
```

```ts
// src/config/options.ts
import { TransportOptions } from './transport-options';

export interface SdkOptions {
  dsn: string;
  service?: string;
  environment?: string;
  enabled?: boolean;
  debug?: boolean;
  transport?: TransportOptions;
}
```

```ts
// src/config/resolve-config.ts
import { SdkConfig } from './config';
import { Dsn } from './dsn';
import { SdkOptions } from './options';
import { transportDefaults } from '../constants/transport-defaults';
import { retryDefaults } from '../constants/retry-defaults';
import { breakerDefaults } from '../constants/breaker-defaults';

export function resolveConfig(options: SdkOptions): SdkConfig {
  const config: SdkConfig = {
    dsn: new Dsn(options.dsn),
    service: options.service ?? 'unknown-service',
    environment: options.environment ?? 'production',
    enabled: options.enabled ?? true,
    debug: options.debug ?? false,
    transport: Object.freeze({
      ...transportDefaults,
      ...options.transport,
      retry: Object.freeze({ ...retryDefaults, ...options.transport?.retry }),
      breaker: Object.freeze({ ...breakerDefaults, ...options.transport?.breaker }),
    }),
  };
  return Object.freeze(config);
}
```

```ts
// src/foundation/randomness.ts
export interface Randomness {
  next(): number;
}
```

```ts
// src/foundation/system-randomness.ts
import { Randomness } from './randomness';

export class SystemRandomness implements Randomness {
  next(): number {
    return Math.random();
  }
}
```

```ts
// tests/support/fixed-randomness.ts  (class fake — MUST compile after the interface grows)
import { Randomness } from '../../src/foundation/randomness';

export class FixedRandomness implements Randomness {
  constructor(private readonly value: number) {}

  next(): number {
    return this.value;
  }
}
```

**`createSdk` (`src/sdk.ts`) — the registration insertion point.** The function instantiates
collaborators, builds `pipeline`/`dispatcher`/`context`/`sdk`, then installs sources. The
exact current sequence around source installation (lines ~191–196):

```ts
  const pipeline = new Pipeline([]);
  const context: EventContext = { service: config.service, environment: config.environment };
  const sdk = new Sdk(pipeline, dispatcher, diagnostics, clock, context);
  const writeGuard: WriteGuard = { active: false };
  const consoleSource = new ConsoleSource(sdk, clock, config.service, config.environment, diagnostics, writeGuard);
  consoleSource.install();
```

The `AsyncLocalStorageContextManager` registration is inserted **immediately before**
`const consoleSource = ...` / `consoleSource.install()` — i.e. before *any* source is
installed, after `sdk` is constructed. This satisfies issue criterion lines 63–65 ("before
installing sources") and design principle 2 (no side effects until `init()` → `createSdk`).

`createSdk` already accepts an injectable dependency bag
(`clock?/exporter?/randomness?/signals?/processErrors?/processExit?/diagnostics?`) — tests
drive it hermetically with the existing `tests/support` doubles; no network, no real signals.

**Who constructs `EventContext` today** (these must keep compiling unchanged — the "no
breakage" criterion, because all three new fields are optional):

- `src/sdk.ts` line 192 — `{ service, environment }` inline.
- `src/capture/errors/to-error-event.ts` — receives an `EventContext` parameter.
- `src/capture/errors/global-error-hooks.ts` — holds an `EventContext` field.
- `tests/capture/errors/to-error-event.test.ts` line 4 — `{ service: 'test-svc', environment: 'test' }`.

**Who implements `Randomness` today** (the compile-impact surface of growing the interface):

- `src/foundation/system-randomness.ts` — `SystemRandomness` (production impl; **modified**).
- `tests/support/fixed-randomness.ts` — `FixedRandomness` (class fake; **modified** — a class
  `implements Randomness` must implement every member or it fails `typecheck`).
- `src/delivery/retry-policy.ts` and its tests consume `Randomness.next()` only — unaffected by
  the new `bytes` member (they never call it).

**Toolchain facts that shape this plan:**

- `tsconfig.json`: `strict: true`, `noUncheckedIndexedAccess: true`, **`exactOptionalPropertyTypes`
  is not set**. So `traceId?: string`, `spanId?: string`, `release?: string` need no `| undefined`
  gymnastics — a plain optional property accepts both "key omitted" and "key present", matching the
  intent and the existing model style.
- `tsconfig.json` `include: ["src", "tests"]` and `npm run typecheck` is `tsc --noEmit` over both.
  Therefore `src/tracing/context-accessor.ts` importing `@opentelemetry/api` **fails typecheck
  unless the packages are physically installed in `node_modules`** — "add to `dependencies`" means
  run `npm install`, not merely edit `package.json`.
- `node_modules/@opentelemetry` **does not exist yet** (verified). The two OTel packages are net-new.
- `jest.config.cjs`: `roots: ['<rootDir>/tests']`, `testMatch: ['**/*.test.ts']` — a broad glob
  that auto-discovers any new subdirectory under `tests/`. `tests/tracing/` is net-new and will be
  picked up with no config change.
- `tsup.config.ts` ships `src/index.ts` only; tests are never bundled. `src/tracing/context-accessor.ts`
  is reachable from `src` and will compile in `tsc`, but is **not** added to any export surface in
  Issue 1 (no `index.ts` re-export, no new tsup entry).

## What this issue ships (and deliberately does not)

Ships seven small artifacts — the foundation every later Phase 5 piece depends on:

1. **`package.json`** — `@opentelemetry/api` and `@opentelemetry/context-async-hooks` added to
   `dependencies` and physically installed.
2. **`src/foundation/randomness.ts`** — `Randomness` interface gains `bytes(n: number): Buffer`.
3. **`src/foundation/system-randomness.ts`** — `SystemRandomness` implements `bytes` via
   `randomBytes(n)` from `node:crypto`.
4. **`src/model/event-context.ts`** — `EventContext` gains `traceId?`, `spanId?`, `release?` (all optional).
5. **`src/config/options.ts`** + **`src/config/config.ts`** — both gain `release?: string`.
6. **`src/config/resolve-config.ts`** — passes `release` through when present (omitted otherwise).
7. **`src/sdk.ts`** — `createSdk` registers `new AsyncLocalStorageContextManager().enable()` as the
   global OTel context manager, before sources are installed.
8. **`src/tracing/context-accessor.ts`** (NEW) — `ContextAccessor` reads the active OTel span context.

Plus the **modified test fake** `tests/support/fixed-randomness.ts` (gains `bytes`) and the
**new test** `tests/tracing/context-accessor.test.ts` (covers `ContextAccessor` + the
`createSdk` registration assertion).

Deliberately **out of scope for Issue 1** (locked by README / phase spec — these belong to
later Phase 5 issues; do **not** pull them forward):

- **`ContextEnricher`** (`src/processing/context-enricher.ts`) and Pipeline wiring → **Issue 2**.
- **`Integration` port** (`src/integrations/integration.ts`) → **Issue 3**.
- **`createRequestSpanContext`** (`src/integrations/request-span-context.ts`) — the consumer of
  `Randomness.bytes` → **Issue 3**. Issue 1 only *adds* `bytes`; nothing calls it yet.
- **`ExpressIntegration`**, subpath `@pentastack/sdk/express`, E2E test → **Issue 3**.
- **`NestIntegration`**, `PentastackModule`, subpath `@pentastack/sdk/nestjs` → **Issue 4**.
- **`tsup.config.ts` entry points** and **`src/index.ts` re-exports** are **untouched** — no
  subpath build entries are added until Issues 3–4 ship the modules they export.
- **`express` / NestJS `peerDependencies`** → added in Issues 3–4 alongside their integrations.
- Real `TracerProvider`, sampler, `OtelSpanExporter`, W3C `traceparent` extraction → Phase 6.

> **Doc-vs-code note (flag at doc-sync time, do not act on it here).**
> `ARCHITECTURE.md` §12 (line 584) states "`ContextAccessor` wraps `trace.getActiveSpan()`."
> Issue 1 deliberately wraps `trace.getSpanContext(context.active())` instead — this is the
> **accepted recommendation of spec Open Question 1** (README locked convention 1). Rationale:
> in Phase 5 there are no real `Span` objects, only bare `SpanContext` values set via
> `trace.setSpanContext`; `getActiveSpan()` would return `undefined` for those. `getSpanContext(
> context.active())` is the *universal* reader — it sees bare contexts (Phase 5) **and** real
> spans (Phase 6 `TracingBridge`). Per CLAUDE.md ("if code and that doc disagree … propose doc
> changes first"), the §12 divergence is a *known, sequenced* one tracked by the phase plan; the
> doc gets the `getSpanContext` correction at the Phase 5 doc-sync step. Do not "match the
> diagram" by using `getActiveSpan()` — it would make every Phase 5 correlation return `undefined`.

## Key design decisions

### 1. `ContextAccessor` wraps `trace.getSpanContext(context.active())`, not `trace.getActiveSpan()`

**Chosen:** read the bare span context off the active context object.

```ts
const sc = trace.getSpanContext(context.active());
```

**Rejected — `trace.getActiveSpan()`:** returns a `Span | undefined`, and is `undefined` unless
a *real* `Span` is on the context. Phase 5 integrations put a bare `SpanContext` on the context
via `trace.setSpanContext(...)` (no `Span` object), so `getActiveSpan()` would always return
`undefined` here and correlation would silently never happen. `getSpanContext(context.active())`
reads both representations, so the same `ContextAccessor` works unchanged when Phase 6 adds real
spans. This is the locked convention (README §1, spec Open Question 1). ARCHITECTURE §12 noted
for doc-sync (see the doc-vs-code note above).

### 2. All-zero IDs return `undefined` via `isValidTraceId` / `isValidSpanId`

OTel represents an invalid/root span context with an all-zero `traceId` (32 zeros) and/or
all-zero `spanId` (16 zeros). `@opentelemetry/api` exports `isValidTraceId` and `isValidSpanId`
exactly for this. `ContextAccessor.getSpanContext()` returns `undefined` when either guard fails,
so an "active context with no real trace" is correctly reported as "no span context". This is
also the safety net against a degenerate ID source (the spec's "never emit all-zero" boundary).

**Rejected — string-compare against a literal zero string:** redeclares logic OTel already ships,
and is brittle to lowercase/length assumptions. Use the library predicates.

### 3. No interface file for `ContextAccessor` — it is a concrete, structurally-fakeable class

**Chosen:** `ContextAccessor` is a plain class with a single method and **no constructor
parameters** (it reads the OTel global directly). Tests that need to fake it (Issue 2's
`ContextEnricher`) pass a plain object `{ getSpanContext: () => fakeVal }` — TypeScript's
structural typing accepts it wherever a `ContextAccessor` is expected.

**Rejected — extracting a `SpanContextReader` port + impl:** the spec explicitly says
"Structurally fakeable for tests — no separate interface file needed." A one-method class read
off a global needs no port; adding one is indirection without payoff and contradicts the spec.
This matches CLAUDE.md "one thing per file" without over-abstracting.

### 4. `Randomness.bytes(n): Buffer` returns `Buffer`, not `Uint8Array`

**Chosen:** `bytes(n: number): Buffer`, implemented as `return randomBytes(n);`.

**Rejected — `Uint8Array`:** the sole downstream consumer (Issue 3's `createRequestSpanContext`)
calls `.toString('hex')` to produce W3C trace/span IDs. `.toString('hex')` is a `Buffer` method
(Node), not on a plain `Uint8Array`. `node:crypto`'s `randomBytes(n)` already returns a `Buffer`,
so `Buffer` is both the natural return type and the one the consumer needs — no cast, no
conversion. `bytes` is added to the interface now (Issue 1) but **first exercised in Issue 3**;
in Issue 1 it only has to exist and be implemented by every `Randomness` impl.

### 5. `release` is **optional** end-to-end and **omitted** (not `undefined`) when absent

**Chosen:** `release?: string` on `SdkOptions`, `SdkConfig`, and `EventContext`. In
`resolveConfig`, thread it through with a conditional spread so the *key is absent* when the
caller did not supply one:

```ts
...(options.release !== undefined && { release: options.release })
```

**Rejected — `release: options.release` (always present, possibly `undefined`):** would set
`config.release = undefined` for every app that omits it, which is a different shape from "no
release configured" and would later force `ContextEnricher` (Issue 2) to test `!== undefined`
on a key it could otherwise just spread. Omission keeps the frozen config minimal and mirrors
the `ContextEnricher` conditional-spread pattern the spec itself uses. No default, no validation
— full precedence is Phase 8's job (spec out-of-scope).

`exactOptionalPropertyTypes` is off, so `release?: string` needs no `| undefined`; a plain
optional is correct and matches the existing model/config style.

### 6. `AsyncLocalStorageContextManager` registered in `createSdk`, never at import time

**Chosen:** the single line

```ts
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
```

is placed in `createSdk`, immediately before the first source is installed. It replaces OTel's
default `NoopContextManager` (under which `context.with(ctx, fn)` runs `fn` but
`context.active()` still returns `ROOT_CONTEXT` — i.e. no propagation). With ALS enabled,
`context.with()` propagates the active context through every async continuation, which is the
mechanism Issues 3–4 rely on.

**Rejected — registering at module import (e.g. top of `src/index.ts`):** violates design
principle 2 ("importing the package has no side effects"). Registration is a runtime effect and
belongs at the composition root, gated behind `init()` → `createSdk`.

### 7. `EventContext` gains the fields directly — no `Pick`/`Omit` derivation

`traceId`, `spanId`, `release` are genuinely new optional fields, not slices of an existing
shape. Adding them inline (`traceId?: string` etc.) reuses nothing to derive and duplicates
nothing — the CLAUDE.md "reuse via `Pick`/`Omit`" rule targets duplicated shapes, which this is
not. No casting, no `any`.

## Exact typed interfaces / signatures (final shapes)

### `package.json` (MODIFIED — `dependencies` block added)

A new top-level `"dependencies"` key (the file currently has none):

```jsonc
"dependencies": {
  "@opentelemetry/api": "^1.9.0",
  "@opentelemetry/context-async-hooks": "^1.30.0"
}
```

(Exact patch versions follow whatever `npm install @opentelemetry/api
@opentelemetry/context-async-hooks` resolves; `^1` range satisfies the issue's "any v1+".
`peerDependencies`/`devDependencies` are untouched in Issue 1.)

### `src/foundation/randomness.ts` (MODIFIED)

```ts
export interface Randomness {
  next(): number;
  bytes(count: number): Buffer;
}
```

### `src/foundation/system-randomness.ts` (MODIFIED)

```ts
import { randomBytes } from 'node:crypto';
import { Randomness } from './randomness';

export class SystemRandomness implements Randomness {
  next(): number {
    return Math.random();
  }

  bytes(count: number): Buffer {
    return randomBytes(count);
  }
}
```

### `src/model/event-context.ts` (MODIFIED)

```ts
export interface EventContext {
  service: string;
  environment: string;
  release?: string;
  traceId?: string;
  spanId?: string;
}
```

### `src/config/options.ts` (MODIFIED)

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
}
```

### `src/config/config.ts` (MODIFIED)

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
}
```

### `src/config/resolve-config.ts` (MODIFIED — one conditional-spread line)

```ts
export function resolveConfig(options: SdkOptions): SdkConfig {
  const config: SdkConfig = {
    dsn: new Dsn(options.dsn),
    service: options.service ?? 'unknown-service',
    environment: options.environment ?? 'production',
    ...(options.release !== undefined && { release: options.release }),
    enabled: options.enabled ?? true,
    debug: options.debug ?? false,
    transport: Object.freeze({
      ...transportDefaults,
      ...options.transport,
      retry: Object.freeze({ ...retryDefaults, ...options.transport?.retry }),
      breaker: Object.freeze({ ...breakerDefaults, ...options.transport?.breaker }),
    }),
  };
  return Object.freeze(config);
}
```

### `src/tracing/context-accessor.ts` (NEW)

```ts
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

### `src/sdk.ts` (MODIFIED — two new imports + one registration line)

Add to the import block:

```ts
import { context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
```

Insert the registration in `createSdk`, immediately before the first source is installed
(between `const writeGuard: WriteGuard = { active: false };` and
`const consoleSource = new ConsoleSource(...)`):

```ts
  const writeGuard: WriteGuard = { active: false };
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  const consoleSource = new ConsoleSource(sdk, clock, config.service, config.environment, diagnostics, writeGuard);
  consoleSource.install();
```

> Naming: OTel exports an object named `context` from `@opentelemetry/api`. `createSdk` already
> has a local `const context: EventContext` (line 192). **Name collision.** Resolve by aliasing
> the OTel import: `import { context as otelContext } from '@opentelemetry/api';` and call
> `otelContext.setGlobalContextManager(...)`. (Do **not** rename the existing local `context`
> — that would ripple into `Sdk` construction and the error hooks. The alias is local to the
> import.) `context-accessor.ts` has no such local, so it imports plain `context` there.

### `tests/support/fixed-randomness.ts` (MODIFIED — gains `bytes` so it keeps compiling)

```ts
import { Randomness } from '../../src/foundation/randomness';

export class FixedRandomness implements Randomness {
  constructor(private readonly value: number) {}

  next(): number {
    return this.value;
  }

  bytes(count: number): Buffer {
    return Buffer.alloc(count, this.value);
  }
}
```

Deterministic body (`Buffer.alloc(count, this.value)` fills `count` bytes with the low 8 bits of
`value`). **Compile-only for Issue 1** — no Issue-1 test calls it. Note: `new FixedRandomness(0)
.bytes(16)` yields an all-zero (invalid) ID; that matters only when `createRequestSpanContext`
consumes it in Issue 3 (use a non-zero `value` there), and is explicitly **not** Issue 1's concern.

## TDD sequence (vertical slices: one test → minimal code → green → refactor)

Slices are ordered so each is independently green before the next, with no throwaway code.
Slices 1–3 are driven primarily by the **compilation gate** (`npm run typecheck`) — for a type
or interface, "RED" means "the file does not compile / the impl is missing a member" and "GREEN"
means "it compiles and accepts/forbids exactly what it should." Slice 4 (`ContextAccessor`) and
Slice 5 (the `createSdk` registration assertion) have genuine runtime behavior and get behavior
tests in `tests/tracing/context-accessor.test.ts`.

> **Determinism / context-manager note (critical — read before writing Slice 4).** OTel's
> default global context manager is `NoopContextManager`: under it, `context.with(ctx, fn)` calls
> `fn` but `context.active()` *still returns `ROOT_CONTEXT`* — so `trace.getSpanContext(context
> .active())` returns `undefined` even when you wrapped a valid span context. A `ContextAccessor`
> test that omits manager registration would return `undefined` in **all** cases and look like a
> `ContextAccessor` bug. Therefore `tests/tracing/context-accessor.test.ts` **must** register the
> ALS manager in `beforeAll`:
> ```ts
> beforeAll(() => {
>   context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
> });
> ```
> All three `ContextAccessor` logic cases depend on this. Fake span contexts must include a
> `traceFlags` field (`SpanContext` requires it), e.g. `TraceFlags.SAMPLED`.

---

### Slice 0 — install the OTel dependencies (precondition for every later slice)

Not a test. `src/tracing/context-accessor.ts` and `src/sdk.ts` will `import` from
`@opentelemetry/*`; `tsc` (and ts-jest) cannot resolve them until they are physically present.

**Run:**

```
npm install @opentelemetry/api @opentelemetry/context-async-hooks
```

Confirm `package.json` now has a `"dependencies"` block with both packages and that
`node_modules/@opentelemetry/api` and `node_modules/@opentelemetry/context-async-hooks` exist.
Do not touch `peerDependencies` (Express/Nest deps land in Issues 3–4).

---

### Slice 1 — `Randomness.bytes` exists and every implementation provides it

**RED.** Add `tests/foundation/system-randomness.test.ts`:

```ts
import { SystemRandomness } from '../../src/foundation/system-randomness';

describe('SystemRandomness.bytes', () => {
  it('returns a Buffer of the requested length', () => {
    const randomness = new SystemRandomness();

    const buffer = randomness.bytes(16);

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer).toHaveLength(16);
  });

  it('produces a hex string of twice the byte length', () => {
    const randomness = new SystemRandomness();

    expect(randomness.bytes(8).toString('hex')).toHaveLength(16);
  });
});
```

Run `npx jest tests/foundation/system-randomness.test.ts` → **fails to compile**: `bytes` is not
on `Randomness` / not implemented by `SystemRandomness`.

**GREEN.** Edit `src/foundation/randomness.ts` to add `bytes(count: number): Buffer;`. Edit
`src/foundation/system-randomness.ts` to `import { randomBytes } from 'node:crypto'` and implement
`bytes(count) { return randomBytes(count); }`. Edit `tests/support/fixed-randomness.ts` to add
`bytes(count) { return Buffer.alloc(count, this.value); }` (otherwise the class no longer satisfies
`Randomness` and **every test file that imports it fails to compile**). Re-run → **passes**.

**REFACTOR.** None — two one-line method additions plus the fake.

---

### Slice 2 — `EventContext` carries optional `traceId`/`spanId`/`release` and stays back-compatible

**RED.** Add `tests/model/event-context.test.ts`:

```ts
import { EventContext } from '../../src/model/event-context';

describe('EventContext', () => {
  it('carries optional traceId, spanId, and release', () => {
    const context: EventContext = {
      service: 'checkout',
      environment: 'test',
      release: '1.2.3',
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
    };

    expect(context.release).toBe('1.2.3');
    expect(context.traceId).toHaveLength(32);
    expect(context.spanId).toHaveLength(16);
  });

  it('is valid with only the required fields (the new fields are optional)', () => {
    const context: EventContext = { service: 'checkout', environment: 'test' };

    expect(context.traceId).toBeUndefined();
    expect(context.spanId).toBeUndefined();
    expect(context.release).toBeUndefined();
  });
});
```

Run `npx jest tests/model/event-context.test.ts` → **fails to compile**: `release`/`traceId`/`spanId`
are not on `EventContext`.

**GREEN.** Add the three optional fields to `src/model/event-context.ts`. Re-run → **passes**.
The second `it` block is the "no breakage" guarantee made explicit: it compiles only because the
fields are optional (drop a `?` to see it fail, then restore).

**REFACTOR.** None.

---

### Slice 3 — `SdkConfig`/`SdkOptions` carry `release`; `resolveConfig` passes it through (and omits it when absent)

**RED.** Add `tests/config/resolve-config-release.test.ts`:

```ts
import { resolveConfig } from '../../src/config/resolve-config';

describe('resolveConfig release', () => {
  it('passes release through when present', () => {
    const config = resolveConfig({ dsn: 'https://k@i.io/1', release: '2.0.0' });

    expect(config.release).toBe('2.0.0');
  });

  it('omits release when the caller does not supply one', () => {
    const config = resolveConfig({ dsn: 'https://k@i.io/1' });

    expect('release' in config).toBe(false);
  });
});
```

> `'https://k@i.io/1'` is the exact valid DSN literal already used by
> `tests/config/resolve-config.test.ts` (https + public key present, which the `Dsn` constructor
> requires). Reuse it verbatim so the `Dsn` constructor does not throw.

Run `npx jest tests/config/resolve-config-release.test.ts` → first `it` **fails to compile**
(`config.release` does not exist on `SdkConfig`; `release` is not an accepted `SdkOptions` key).

**GREEN.** Add `release?: string` to `src/config/options.ts` and `src/config/config.ts`. Add the
conditional-spread line `...(options.release !== undefined && { release: options.release }),` to
`resolveConfig`. Re-run → both `it` blocks **pass** (`'release' in config` is `false` because the
spread contributes nothing when `options.release` is `undefined`).

**REFACTOR.** None.

---

### Slice 4 — `ContextAccessor` reads the active span context; rejects "none" and all-zero IDs

**RED.** Add `tests/tracing/context-accessor.test.ts`:

```ts
import { context, trace, TraceFlags } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { ContextAccessor } from '../../src/tracing/context-accessor';

beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
});

describe('ContextAccessor.getSpanContext', () => {
  const accessor = new ContextAccessor();

  it('returns traceId/spanId inside an active span context', () => {
    const spanContext = {
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      traceFlags: TraceFlags.SAMPLED,
    };

    const active = context.with(trace.setSpanContext(context.active(), spanContext), () =>
      accessor.getSpanContext()
    );

    expect(active).toEqual({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) });
  });

  it('returns undefined outside any span context', () => {
    expect(accessor.getSpanContext()).toBeUndefined();
  });

  it('returns undefined when the active span context has an all-zero traceId', () => {
    const spanContext = {
      traceId: '0'.repeat(32),
      spanId: 'b'.repeat(16),
      traceFlags: TraceFlags.SAMPLED,
    };

    const result = context.with(trace.setSpanContext(context.active(), spanContext), () =>
      accessor.getSpanContext()
    );

    expect(result).toBeUndefined();
  });
});
```

Run `npx jest tests/tracing/context-accessor.test.ts` → **fails to compile**:
`src/tracing/context-accessor.ts` does not exist.

**GREEN.** Create `src/tracing/context-accessor.ts` exactly as in "Exact typed interfaces"
(wraps `trace.getSpanContext(context.active())`, guards with `isValidTraceId`/`isValidSpanId`,
returns `{ traceId, spanId } | undefined`). Re-run → all three **pass**.

> If the first `it` returns `undefined`, the ALS `beforeAll` is missing or not enabled — that is
> the `NoopContextManager` trap, not a `ContextAccessor` bug. The all-zero case passes because
> `isValidTraceId('0'.repeat(32))` is `false`.

**REFACTOR.** None — the class is its final shape.

---

### Slice 5 — `createSdk` registers the ALS context manager before sources install

This is issue criterion lines 63–65: after `createSdk`, `context.with()` actually propagates
(i.e. the global manager is no longer the Noop). Folded into `tests/tracing/context-accessor.test.ts`
as its own `describe` (task item 8 names only this one new test file).

**RED.** Add to `tests/tracing/context-accessor.test.ts`:

```ts
import { createSdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
// plus the existing fake process-port doubles in tests/support (signals/errors/exit) and a
// Diagnostics double — match exactly what tests/integration/*.test.ts already inject into createSdk.

describe('createSdk context manager registration', () => {
  it('registers a context manager so context.with propagates the active span', async () => {
    const sdk = createSdk(resolveConfig({ dsn: 'https://k@i.io/1' }), {
      clock: new FakeClock(0),
      exporter: new InMemoryExporter(),
      randomness: new FixedRandomness(1),
      // signals / processErrors / processExit / diagnostics: the no-op test doubles
    });

    const spanContext = {
      traceId: 'c'.repeat(32),
      spanId: 'd'.repeat(16),
      traceFlags: TraceFlags.SAMPLED,
    };
    const seen = context.with(trace.setSpanContext(context.active(), spanContext), () =>
      new ContextAccessor().getSpanContext()
    );

    expect(seen).toEqual({ traceId: 'c'.repeat(32), spanId: 'd'.repeat(16) });

    await sdk.shutdown();
  });
});
```

> **Drive `createSdk` hermetically.** It patches `console.*` and `process.stdout.write` on
> install and registers process listeners — inject the existing `tests/support` doubles for
> `clock`, `exporter`, `randomness`, `signals`, `processErrors`, `processExit`, `diagnostics`
> (copy the exact dependency bag from `tests/integration/*.test.ts`, which already build a real
> `Sdk` this way). **`await sdk.shutdown()`** at the end unpatches console/stdout and removes
> listeners so this file does not leak global state into other suites.
>
> **Assert the positive, never a clean-slate negative.** OTel stores the global manager on a
> process-global symbol that can persist across Jest files, and `setGlobalContextManager`'s
> duplicate-registration behavior is version-dependent (spec Open Question 2 hedges on it). This
> test asserts only that *after `createSdk`, propagation works* — which is true whether or not a
> prior file (e.g. Slice 4's `beforeAll`) already registered ALS. Do **not** assert
> `context.active() === ROOT_CONTEXT` before `createSdk`, and do not try to prove the Noop was the
> prior manager.

Run → **fails** before the registration line is added to `createSdk` *if* this were the only
test file registering a manager; because Slice 4's `beforeAll` already enabled ALS in this same
file, the propagation assertion may pass regardless. To see the registration line's effect in
isolation, run this `describe` alone via `npx jest tests/tracing/context-accessor.test.ts -t
"registers a context manager"` **before** Slice 4's `beforeAll` is added — or trust the criterion
is exercised end-to-end by Issues 3–4's E2E, where no test-level `beforeAll` exists.

**GREEN.** Add the two OTel imports to `src/sdk.ts` (aliasing `context as otelContext` to avoid
the local `context: EventContext` collision) and insert
`otelContext.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());`
immediately before `const consoleSource = ...`. Re-run → **passes**.

**REFACTOR.** None.

---

### Slice 6 — Regression gate: the whole pre-existing suite stays green

Not a new test — a verification slice. The modified `src/` files (interface + two model/config
interfaces + `resolve-config` + `sdk`) and the modified `FixedRandomness` fake must not perturb
any Phase 1–4 test.

**Verify:** `npm run typecheck`, then `npm run build`, then `npm test`. All must pass with **zero
edits to any pre-existing test file** other than `tests/support/fixed-randomness.ts` (which is the
one fake the interface change forces). In particular confirm these still compile untouched:
`src/sdk.ts` line-192 `EventContext` construction, `src/capture/errors/to-error-event.ts`,
`tests/capture/errors/to-error-event.test.ts` (all build `EventContext` without the new fields),
and every `tests/delivery/*` file that constructs `new FixedRandomness(...)`.

If any existing file other than `fixed-randomness.ts` required editing to keep compiling, a field
was added wrong (likely made required, or `release` was set to `undefined` instead of omitted) —
fix the optionality/spread, do not edit the consumers.

## File list

### New files

| Path | Contents |
|---|---|
| `src/tracing/context-accessor.ts` | `ContextAccessor` — wraps `trace.getSpanContext(context.active())`, guards all-zero IDs |
| `tests/foundation/system-randomness.test.ts` | Slice 1: `bytes` returns a `Buffer` of length `n` |
| `tests/model/event-context.test.ts` | Slice 2: optional `traceId`/`spanId`/`release`; back-compatible |
| `tests/config/resolve-config-release.test.ts` | Slice 3: `release` passed through / omitted |
| `tests/tracing/context-accessor.test.ts` | Slices 4–5: `ContextAccessor` behavior + `createSdk` registration |

### Modified files

| Path | Change |
|---|---|
| `package.json` | Add `dependencies`: `@opentelemetry/api`, `@opentelemetry/context-async-hooks` (via `npm install`) |
| `src/foundation/randomness.ts` | Add `bytes(count: number): Buffer` to `Randomness` |
| `src/foundation/system-randomness.ts` | Import `randomBytes` from `node:crypto`; implement `bytes` |
| `src/model/event-context.ts` | Add `release?`, `traceId?`, `spanId?` (all optional) |
| `src/config/options.ts` | Add `release?: string` to `SdkOptions` |
| `src/config/config.ts` | Add `release?: string` to `SdkConfig` |
| `src/config/resolve-config.ts` | Conditional-spread `release` through when present |
| `src/sdk.ts` | Import `context as otelContext` + `AsyncLocalStorageContextManager`; register before sources |
| `tests/support/fixed-randomness.ts` | Implement `bytes` (`Buffer.alloc(count, this.value)`) so the fake keeps compiling |

### Untouched (explicitly verified, not edited)

- `tsup.config.ts`, `src/index.ts` — no subpath entries/re-exports until Issues 3–4 ship the modules.
- `src/capture/errors/to-error-event.ts`, `src/capture/errors/global-error-hooks.ts`,
  `tests/capture/errors/to-error-event.test.ts`, `src/sdk.ts` line-192 — `EventContext` constructors
  that keep compiling because the new fields are optional.
- `src/delivery/retry-policy.ts` and `tests/delivery/*` — consume `Randomness.next()` only; the new
  `bytes` member does not affect them.

## Acceptance gate

Run, in order; all must pass with no edits to any pre-existing file except
`tests/support/fixed-randomness.ts`:

```
npm install @opentelemetry/api @opentelemetry/context-async-hooks   # Slice 0 — deps physically present
npm run typecheck      # tsc --noEmit over src+tests — clean: OTel imports resolve, no any/as
npm run build          # tsup → dist/ (ESM + CJS + .d.ts) — clean; index surface unchanged
npm test               # jest — full suite green (Phase 1–4 regression gate + new slices)
```

Targeted runs used while developing:

```
npx jest tests/foundation/system-randomness.test.ts        # slice 1: Randomness.bytes
npx jest tests/model/event-context.test.ts                 # slice 2: optional context fields
npx jest tests/config/resolve-config-release.test.ts        # slice 3: release passthrough/omit
npx jest tests/tracing/context-accessor.test.ts             # slices 4–5: ContextAccessor + registration
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `@opentelemetry/api` + `@opentelemetry/context-async-hooks` in `dependencies` | Slice 0 + `package.json` shape; `typecheck`/`build` resolve the imports |
| `Randomness.bytes(n): Buffer`; `SystemRandomness` impl via `crypto.randomBytes` | Slice 1 + final shapes of `randomness.ts` / `system-randomness.ts` |
| `EventContext` has `traceId?`/`spanId?`/`release?`; existing constructors compile unchanged | Slice 2 + Slice 6 (regression gate) |
| `SdkConfig`/`SdkOptions` have `release?`; `resolveConfig` passes it through | Slice 3 |
| `createSdk` registers `AsyncLocalStorageContextManager` before sources; asserted by unit test | Slice 5 (registration `describe` in `context-accessor.test.ts`) |
| `ContextAccessor.getSpanContext()` returns `{traceId,spanId}` inside / `undefined` outside | Slice 4 (cases 1 & 2) |
| `ContextAccessor.getSpanContext()` returns `undefined` for all-zero traceId | Slice 4 (case 3) |
| `npm run build` and `npm run typecheck` clean | Acceptance gate (`typecheck` + `build`) |
| All Phase 1–4 tests pass unchanged | Slice 6 + `npm test` |
| Strongly typed (no `any`/`as`), no comments, one thing per file | All files reviewed against CLAUDE.md |

## Review Order

Read the change top-to-bottom (deps → foundation → model/config → composition root →
new reader → its tests):

1. `package.json` — the two OTel `dependencies` everything else imports
2. `src/foundation/randomness.ts` — `Randomness` gains `bytes(count): Buffer`
3. `src/foundation/system-randomness.ts` — `bytes` via `node:crypto` `randomBytes`
4. `src/model/event-context.ts` — `EventContext` gains optional `release`/`traceId`/`spanId`
5. `src/config/options.ts` — `SdkOptions` gains `release?`
6. `src/config/config.ts` — `SdkConfig` gains `release?`
7. `src/config/resolve-config.ts` — conditional-spread `release` passthrough
8. `src/sdk.ts` — `createSdk` registers the ALS context manager before sources install
9. `src/tracing/context-accessor.ts` — `ContextAccessor` reads the active span context
10. `tests/support/fixed-randomness.ts` — fake gains `bytes` to keep compiling
11. `tests/foundation/system-randomness.test.ts` — proves `bytes` returns a sized `Buffer`
12. `tests/model/event-context.test.ts` — proves the new fields are optional + back-compatible
13. `tests/config/resolve-config-release.test.ts` — proves `release` passthrough/omission
14. `tests/tracing/context-accessor.test.ts` — proves `ContextAccessor` behavior + `createSdk` registration
