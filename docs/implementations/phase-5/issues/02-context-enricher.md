# Issue 2 — ContextEnricher + Pipeline wiring

**Type:** AFK · **Slice of** `docs/implementations/phase-5/specs/phase-5-request-context.md`

## What to build

The first real `Processor`: `ContextEnricher` stamps every event with authoritative
`service`/`environment`/`release` from config and `traceId`/`spanId` from the active OTel
context. Wired as the first (and currently only) processor in `createSdk`'s `Pipeline`.

**`ContextEnricher`** (`src/processing/context-enricher.ts`):

- Implements `Processor`.
- Constructor: `(accessor: ContextAccessor, service: string, environment: string, release:
  string | undefined)`.
- `process(event: TelemetryEvent): TelemetryEvent` — returns a **new frozen** event:
  - Spread the incoming event.
  - Replace `context` with a new frozen `EventContext`:
    - `service`: always from config.
    - `environment`: always from config.
    - `release`: included only if `release !== undefined` (omit the field entirely rather than
      setting it to `undefined`).
    - `traceId` and `spanId`: included only when `accessor.getSpanContext()` returns a
      non-null value. Outside a request scope they are absent.
  - Does **not** return `null` — `ContextEnricher` never drops events.

**`createSdk` wiring** (`src/sdk.ts`):

- Construct `ContextAccessor` and `ContextEnricher` in `createSdk`.
- Pass `[contextEnricher]` to `new Pipeline([...])` instead of the current `[]`.
- Individual sources still set `context: { service, environment }` on the events they
  produce. `ContextEnricher` overwrites `context` entirely with the authoritative config
  values, so the per-source context is redundant — but removing it from sources is a
  **separate concern** (Phase 5 leaves source construction unchanged; over-writing is safe).

## Acceptance criteria

- [ ] `src/processing/context-enricher.ts` exports `ContextEnricher implements Processor`.
- [ ] `ContextEnricher.process` returns a new frozen event with `context.service` and
  `context.environment` from config — asserted by `context-enricher.test.ts`.
- [ ] `ContextEnricher.process` includes `context.release` when `release` is a non-undefined
  string, and omits the field when `release` is `undefined` — asserted by
  `context-enricher.test.ts`.
- [ ] `ContextEnricher.process` includes `context.traceId` and `context.spanId` when the
  injected `ContextAccessor` returns a non-null span context, and omits both fields when it
  returns `undefined` — asserted by `context-enricher.test.ts` using a fake `ContextAccessor`.
- [ ] `ContextEnricher` never returns `null` — it always passes the event through (possibly
  enriched).
- [ ] `createSdk` wires `ContextEnricher` as the first processor in `Pipeline`.
- [ ] All existing Phase 1-4 integration tests still pass with the enricher in the pipeline
  (enricher adds `service`/`environment` — values already present, just now from enricher
  rather than individual sources).
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1-4 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

Issue 1 — OTel context foundation (`EventContext` with `traceId?`/`spanId?`/`release?`,
`ContextAccessor`, `AsyncLocalStorageContextManager` registration).
