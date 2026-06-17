# Issue 1 — OTel context foundation: deps, context manager, ContextAccessor, model ext.

**Type:** AFK · **Slice of** `docs/implementations/phase-5/specs/phase-5-request-context.md`

## What to build

The foundation every subsequent Phase 5 piece depends on: OTel dependencies, the
`AsyncLocalStorageContextManager` registration, model extensions, and `ContextAccessor`.
No processors, no integrations — just the plumbing that makes context propagation work.

**New `npm` dependencies:**

- `@opentelemetry/api` (any v1+) — regular dependency.
- `@opentelemetry/context-async-hooks` (any v1+) — regular dependency. Provides
  `AsyncLocalStorageContextManager`.

**`Randomness.bytes(n)` extension:**

- `src/foundation/randomness.ts` — add `bytes(n: number): Buffer` to the interface.
- `src/foundation/system-randomness.ts` — implement using `crypto.randomBytes(n)`.
- Any fake `Randomness` used in existing tests must also implement `bytes`; update them if
  they exist as class implementations (structural fakes / plain objects need no change).

**Model extensions:**

- `src/model/event-context.ts` — add `traceId?: string`, `spanId?: string`, `release?: string`.
  All three are optional; existing sources constructing `EventContext` without them compile
  without change.
- `src/config/options.ts` — add `release?: string`.
- `src/config/config.ts` — add `release?: string`.
- `src/config/resolve-config.ts` — pass `release: options.release` through when present (no
  default, no validation — Phase 8 handles full precedence). If `options.release` is absent,
  the field is omitted from the frozen config.

**`AsyncLocalStorageContextManager` registration:**

- In `createSdk` (`src/sdk.ts`), before any sources are installed, call:
  ```ts
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  ```
  This replaces the OTel default `NoopContextManager`. Calling it here (not at import time)
  respects design principle 2 (importing the package has no side effects).

**`ContextAccessor` class** (`src/tracing/context-accessor.ts`):

- Wraps `trace.getSpanContext(context.active())` from `@opentelemetry/api`.
- Returns `{ traceId: string; spanId: string } | undefined`.
- Validates that both IDs are non-zero before returning: uses `isValidTraceId` and
  `isValidSpanId` from `@opentelemetry/api`. All-zero IDs are OTel's representation of an
  invalid/root context — they must return `undefined`.
- No constructor parameters — reads from the global OTel context.
- Structurally fakeable: tests can pass a plain object `{ getSpanContext: () => fakeVal }`.

## Acceptance criteria

- [ ] `@opentelemetry/api` and `@opentelemetry/context-async-hooks` are in `dependencies` in
  `package.json`.
- [ ] `Randomness` interface has `bytes(n: number): Buffer`; `SystemRandomness` implements it
  via `crypto.randomBytes(n)`.
- [ ] `EventContext` has `traceId?: string`, `spanId?: string`, `release?: string`; all existing
  sources that construct `EventContext` compile without change (fields are optional).
- [ ] `SdkConfig` and `SdkOptions` have `release?: string`; `resolveConfig` passes it through.
- [ ] `createSdk` calls `context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())`
  before installing sources — asserted by a unit test that creates an `Sdk` and verifies
  `context.active()` is not the `ROOT` context inside `context.with(...)`.
- [ ] `ContextAccessor.getSpanContext()` returns `{ traceId, spanId }` inside
  `context.with(trace.setSpanContext(context.active(), fakeSpanCtx), ...)` and `undefined`
  outside — asserted by `context-accessor.test.ts`.
- [ ] `ContextAccessor.getSpanContext()` returns `undefined` when the active span context has
  an all-zero traceId — asserted by `context-accessor.test.ts`.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1-4 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

None — can start immediately.
