# Plan: Issue 1 — Model foundation (`Attributes` type, `LogRecord` extension, `FakeSink`)

> Slice of [`../specs/phase-4-full-log-capture.md`](../specs/phase-4-full-log-capture.md).
> Issue: [`../issues/01-model-foundation.md`](../issues/01-model-foundation.md). Locked
> conventions: [`../issues/README.md`](../issues/README.md). Contract:
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §7 (domain model), §18 (testing).

## Context

Phase 3 is committed. The relevant slice of the codebase Issue 1 builds on:

```
src/
  model/
    telemetry-event.ts     # Kind union + TelemetryEvent { kind; timestamp; context }
    log-record.ts          # LogRecord extends TelemetryEvent { kind: 'log'; message }
    event-context.ts       # EventContext { service; environment; ... }
  capture/
    sink.ts                # Sink { emit(event: TelemetryEvent): void }
  types/                   # does NOT exist yet
tests/
  support/
    fake-clock.ts          # FakeClock implements Clock — the style template for fakes
    fixed-randomness.ts    # FixedRandomness implements Randomness — same style
    test-diagnostics.ts    # factory helper for a Diagnostics double
```

Exact current shapes (verbatim):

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
// src/model/log-record.ts
import { TelemetryEvent } from './telemetry-event';
export interface LogRecord extends TelemetryEvent {
  kind: 'log';
  message: string;
}
```

```ts
// src/capture/sink.ts
import { TelemetryEvent } from '../model/telemetry-event';
export interface Sink {
  emit(event: TelemetryEvent): void;
}
```

**Who constructs `LogRecord` today** (these must keep compiling unchanged — the "no
breakage" acceptance criterion):

- `src/capture/sources/console-source.ts` — `toLogRecord()` returns `{ kind, timestamp,
  message, context }` with no `attributes` key.
- `tests/integration/fault-isolation.test.ts` — `logRecord()` helper returns the same four
  fields inline.
- `tests/delivery/compressor.test.ts` — constructs a `LogRecord` inline for an envelope.

Because `attributes` is added as **optional**, none of these break: a producer that omits an
optional field is always assignable.

**Who implements `Sink` today** (the style template for `FakeSink`):

- `src/sdk.ts` — `class Sdk implements Sink`.
- `tests/integration/fault-isolation.test.ts` — `class ThrowingSink implements Sink`.
- The closest behavioral analogue is `src/delivery/in-memory-exporter.ts` — a recorder with
  a `readonly payloads: ExportPayload[] = []` array. `FakeSink` is the `Sink`-port mirror of
  that pattern, plus a `reset()`.

**Toolchain facts that shape this plan** (`tsconfig.json`): `strict: true`,
`noUncheckedIndexedAccess: true`, **`exactOptionalPropertyTypes` is not set**. So
`attributes?: Attributes` needs no `| undefined` gymnastics — a plain optional property is
correct and matches the existing `EventContext` optionals (`traceId?`, `spanId?`).

## What this issue ships (and deliberately does not)

Ships three pure-data / test-support artifacts. No runtime code path, no library import, no
process state:

1. `src/types/attributes.ts` — `export type Attributes = Record<string, unknown>`.
2. `src/model/log-record.ts` — gains `attributes?: Attributes`.
3. `tests/support/fake-sink.ts` — `FakeSink implements Sink`, recording every `emit()` into
   a `readonly events: TelemetryEvent[]` array, with `reset()` to clear it.

Deliberately **out of scope for Issue 1** (locked by spec / README):

- **`source: string` on `LogRecord` is NOT added here.** It lands in Issue 2, where
  `ConsoleSource` (the producer) is updated in the same commit. Adding a *required*
  `source` now — before any producer sets it — would make `ConsoleSource.toLogRecord()` and
  the two test helpers fail to compile. Issue 1 must leave `npm run typecheck` clean.
- **`level: LogLevel` is NOT added** (locked README convention 1 — deferred to Phase 8 with
  `LevelFilter`). Pino/Winston levels will ride in `attributes` (e.g. `{ level: 'info' }`)
  until then.

> **Doc-vs-code note (flag at doc-sync time, do not act on it here).**
> `ARCHITECTURE.md` §7 draws `LogRecord` with `level: LogLevel`, `attributes: Attributes`
> (required), and `source: SourceName` (required). That diagram is the Phase-8 end state.
> Phase 4 reaches it incrementally: Issue 1 adds `attributes?` (optional), Issue 2 adds
> `source`, Phase 8 adds `level` and tightens `attributes` to required. Per CLAUDE.md
> ("if code and that doc disagree, one of them is a bug; keep them in sync — propose doc
> changes first"), the §7 divergence is a *known, sequenced* one tracked by the phase plan;
> the doc gets a note clarifying the incremental rollout at the Phase 4 doc-sync step. Do
> not pull `level`/required-`source` forward into this issue to "match the diagram".

## Key design decisions

### 1. `Attributes = Record<string, unknown>` as a named `type`, not an `interface`

**Chosen:** `export type Attributes = Record<string, unknown>;` in its own file
`src/types/attributes.ts`.

**Rejected — `interface Attributes extends Record<string, unknown> {}`:** an empty interface
extending an index signature is a lint smell, reads as if fields were forgotten, and an
`interface` cannot alias a mapped/record type as cleanly. A `type` alias states the intent
exactly: "an open bag of string-keyed unknown values."

**Rejected — `Record<string, unknown>` inline at each use site:** violates the zero-tolerance
"reuse over redeclaration" rule and the spec's explicit instruction ("Named once; never
written inline again"). Naming it once is the whole point of the issue.

`unknown` (not `any`): keeps the bag strongly typed at the boundary — consumers must narrow
before use, which satisfies the "no `any`" rule. `Record<string, unknown>` is idiomatic and
already used elsewhere in the spec's adapter snippets (`info: Record<string, unknown>`).

**File placement:** `src/types/` per CLAUDE.md ("types → `types/`") and per the spec's
Project Structure (`types/attributes.ts (NEW)`). The directory does not exist yet; this
issue creates it. One thing per file — `attributes.ts` holds only `Attributes`.

### 2. `attributes` is **optional** on `LogRecord`

**Chosen:** `attributes?: Attributes`.

**Rejected — required `attributes: Attributes`:** would break every existing inline
`LogRecord` construction (`ConsoleSource`, two test helpers), failing `typecheck` and
violating acceptance criterion "existing fields … unchanged / no breakage." A structured
field that not every source populates (console has no structured fields; only Pino/Winston
do) is semantically optional anyway.

This mirrors the existing optionals on `EventContext` (`traceId?`, `spanId?`, `release?`,
`request?`) — consistent with the established model style. With `exactOptionalPropertyTypes`
off, `attributes?: Attributes` accepts both "key omitted" and "key present", which is what
producers need.

### 3. `LogRecord` extends `TelemetryEvent` and adds `attributes` directly — no `Pick`/`Omit`

**Chosen:** keep `LogRecord extends TelemetryEvent` and add the field inline:

```ts
export interface LogRecord extends TelemetryEvent {
  kind: 'log';
  message: string;
  attributes?: Attributes;
}
```

**Rejected — deriving via `Pick`/`Omit`/`Partial`:** the CLAUDE.md "reuse via
`Pick`/`Omit`/`Partial`" rule targets *duplicated* type shapes. `LogRecord` does not
duplicate `TelemetryEvent` — it *extends* it (interface inheritance is already the reuse
mechanism here) and `attributes` is a genuinely new field, not a slice of an existing one.
Forcing a `Pick`/`Omit` derivation would add indirection without removing any duplication.
`attributes: Attributes` reuses the named `Attributes` type — that *is* the reuse this rule
wants. No casting, no `any`.

### 4. `FakeSink` records `TelemetryEvent[]` (the port's type), not `LogRecord[]`

**Chosen:**

```ts
export class FakeSink implements Sink {
  readonly events: TelemetryEvent[] = [];
  emit(event: TelemetryEvent): void { this.events.push(event); }
  reset(): void { this.events.length = 0; }
}
```

**Rejected — `events: LogRecord[]`:** the `Sink.emit` signature accepts `TelemetryEvent`,
and sinks receive *both* `LogRecord` and `ErrorEvent` (see `GlobalErrorHooks` emitting
`ErrorEvent`). Narrowing the recorder to `LogRecord[]` would force a cast at `push` (banned)
and make the fake unusable for error-source tests. The contract suite (Issue 2) and every
source test (Issues 2–4) push through the `Sink` port, so the array must hold the port's
type. Tests that need a `LogRecord` narrow at the *assertion* site, not in the fake.

**`reset()` via `this.events.length = 0`** (mutate in place) keeps the field `readonly`
(reference never reassigned) while clearing contents — `readonly` on a field forbids
reassigning the reference, not mutating the array. This matches how the issue specifies it
("a `reset()` method clears it") and keeps the field `readonly` like
`InMemoryExporter.payloads`. Reassigning (`this.events = []`) is a compile error on a
`readonly` field, so the implementation is forced down this path by the type — the tests
assert only the observable contract (empty after `reset()`), not the clearing mechanism.

**No `guard()`, no logic beyond recording** — the issue says "No logic beyond recording."
`FakeSink` is a test double; it does not swallow errors, freeze, or transform. A throwing
sink is a *separate* double (`ThrowingSink`, already exists for fault-isolation tests).

**Placement in `tests/support/`** — same folder as `fake-clock.ts`, `fixed-randomness.ts`.
It is test support, never shipped (`tsup` builds `src/` only). Style matches the existing
`implements <Port>` fakes exactly.

## Exact typed interfaces / signatures (final shapes)

### `src/types/attributes.ts` (NEW)

```ts
export type Attributes = Record<string, unknown>;
```

### `src/model/log-record.ts` (MODIFIED)

```ts
import { Attributes } from '../types/attributes';
import { TelemetryEvent } from './telemetry-event';

export interface LogRecord extends TelemetryEvent {
  kind: 'log';
  message: string;
  attributes?: Attributes;
}
```

(Adds the `Attributes` import and the one optional field. `kind`, `timestamp` via
inheritance, `context` via inheritance, and `message` are unchanged.)

### `tests/support/fake-sink.ts` (NEW)

```ts
import { Sink } from '../../src/capture/sink';
import { TelemetryEvent } from '../../src/model/telemetry-event';

export class FakeSink implements Sink {
  readonly events: TelemetryEvent[] = [];

  emit(event: TelemetryEvent): void {
    this.events.push(event);
  }

  reset(): void {
    this.events.length = 0;
  }
}
```

Import path style (`../../src/...`) matches the existing `tests/support/fake-clock.ts` and
`tests/support/fixed-randomness.ts`.

## TDD sequence (vertical slices: one test → minimal code → green → refactor)

This issue is pure data, so two of the three artifacts are validated primarily by the
**compilation gate** (`npm run typecheck`) — for a type, "the test fails" means "the file
does not compile / the type rejects a valid value," and "the test passes" means "it
compiles and the type accepts/forbids exactly what it should." `FakeSink` has small but
genuine runtime behavior (record, clear) and gets ordinary behavior tests. The slices are
ordered so each is independently green before the next, with no throwaway code.

> Determinism note: nothing here touches time, randomness, network, or process state, so no
> `FakeClock`/fake-network wiring is needed. The only collaborator is the in-memory array.
>
> Jest-config note: `tests/model/` is a net-new directory. `jest.config.cjs` uses
> `roots: ['<rootDir>/tests']` + `testMatch: ['**/*.test.ts']` — a broad glob that picks up
> any new subdirectory under `tests/` automatically. No config change is required, and
> `npx jest tests/model/log-record.test.ts` will match (not silently no-op).

---

### Slice 1 — `Attributes` exists and a `LogRecord` can carry structured fields

**RED.** Add `tests/model/log-record.test.ts`:

```ts
import { Attributes } from '../../src/types/attributes';
import { LogRecord } from '../../src/model/log-record';

describe('LogRecord with attributes', () => {
  it('carries a structured Attributes bag and exposes its values', () => {
    const attributes: Attributes = { requestId: 'r-1', retries: 3, ok: true };
    const record: LogRecord = {
      kind: 'log',
      timestamp: 0,
      message: 'order placed',
      context: { service: 'checkout', environment: 'test' },
      attributes,
    };

    expect(record.attributes).toEqual({ requestId: 'r-1', retries: 3, ok: true });
  });
});
```

Run `npx jest tests/model/log-record.test.ts` → **fails to compile**: `src/types/attributes.ts`
does not exist and `LogRecord` has no `attributes` property.

**GREEN.** Create `src/types/attributes.ts` with `export type Attributes =
Record<string, unknown>;`. Edit `src/model/log-record.ts` to import `Attributes` and add
`attributes?: Attributes;`. Re-run → **passes**.

**REFACTOR.** None — the type is one line; `LogRecord` already reuses `Attributes` by name.

---

### Slice 2 — `attributes` is optional: omitting it still constructs a valid `LogRecord`

This is the "no breakage" guarantee made explicit as a test.

**RED.** Add to `tests/model/log-record.test.ts`:

```ts
it('is valid without attributes (the key is optional)', () => {
  const record: LogRecord = {
    kind: 'log',
    timestamp: 0,
    message: 'no structured fields',
    context: { service: 'checkout', environment: 'test' },
  };

  expect(record.attributes).toBeUndefined();
});
```

Run → with Slice 1 already green, this **compiles and passes immediately** because
`attributes?` is optional. If `attributes` had been authored as *required*, this block would
fail to compile — which is exactly the regression this slice guards against. (If you want to
*see it fail first*: temporarily drop the `?` in `log-record.ts`, observe the compile error,
restore the `?`.)

**GREEN.** No code change — Slice 1's optional field already satisfies it.

**REFACTOR.** None.

---

### Slice 3 — `FakeSink` records each emitted event in order

**RED.** Add `tests/support/fake-sink.test.ts`:

```ts
import { FakeSink } from './fake-sink';
import { LogRecord } from '../../src/model/log-record';

function logRecord(message: string): LogRecord {
  return {
    kind: 'log',
    timestamp: 0,
    message,
    context: { service: 'checkout', environment: 'test' },
  };
}

describe('FakeSink', () => {
  it('records every emitted event in order', () => {
    const sink = new FakeSink();

    sink.emit(logRecord('first'));
    sink.emit(logRecord('second'));

    expect(sink.events).toHaveLength(2);
    expect(sink.events[0]).toMatchObject({ message: 'first' });
    expect(sink.events[1]).toMatchObject({ message: 'second' });
  });
});
```

Run `npx jest tests/support/fake-sink.test.ts` → **fails to compile**: `fake-sink.ts` does
not exist.

> `noUncheckedIndexedAccess` makes `sink.events[0]` typed `TelemetryEvent | undefined`.
> `toMatchObject` / `toHaveLength` tolerate that without a cast; do **not** add `as` to
> silence it.

**GREEN.** Create `tests/support/fake-sink.ts` with the `FakeSink` class:
`readonly events: TelemetryEvent[] = []` and `emit(event) { this.events.push(event); }`.
Add a `reset()` stub now too (`reset(): void { this.events.length = 0; }`) — it is part of
the public shape and Slice 4 drives it next. Re-run → **passes**.

**REFACTOR.** None — `FakeSink` mirrors `InMemoryExporter`'s recorder shape; nothing to
extract.

---

### Slice 4 — `FakeSink.reset()` clears recorded events

**RED.** Add to `tests/support/fake-sink.test.ts`:

```ts
it('clears recorded events on reset', () => {
  const sink = new FakeSink();
  sink.emit(logRecord('before reset'));

  sink.reset();

  expect(sink.events).toHaveLength(0);
});
```

Assert only the behavioral contract — empty after `reset()`. Do **not** assert array
reference identity (`expect(sink.events).toBe(...)`): that tests *how* `reset()` clears
(in-place mutation vs. reassignment) rather than *what* it guarantees, and would break under
a harmless refactor while behavior is unchanged. Reference identity is already guaranteed for
free by `readonly events` — reassigning the field is a compile error, not something a test
needs to police. To see RED first, omit the `reset()` body in Slice 3 (leave it empty) so the
`toHaveLength(0)` assertion fails, then fill it in.

**GREEN.** Ensure `reset(): void { this.events.length = 0; }`. Re-run → **passes**.

**REFACTOR.** None.

---

### Slice 5 — Regression gate: the whole pre-existing suite stays green

Not a new test — a verification slice. The two changed `src/` files (`attributes.ts` new,
`log-record.ts` +1 optional field) must not perturb any Phase 1/2/3 test.

**Verify:** `npm run typecheck` then `npm test`. Both must pass with zero changes to any
existing test file. In particular, confirm these still compile untouched:
`src/capture/sources/console-source.ts`, `tests/integration/fault-isolation.test.ts`,
`tests/delivery/compressor.test.ts` (all construct `LogRecord` inline without `attributes`).

If any existing file required editing to keep compiling, the field was added wrong (likely
made required) — fix the `?`, do not edit the consumers.

## File list

### New files

| Path | Contents |
|---|---|
| `src/types/attributes.ts` | `export type Attributes = Record<string, unknown>` — one type, one file |
| `tests/support/fake-sink.ts` | `FakeSink implements Sink` — `readonly events: TelemetryEvent[]`, `emit`, `reset` |
| `tests/model/log-record.test.ts` | Slices 1–2: `attributes` carries values; `attributes` is optional |
| `tests/support/fake-sink.test.ts` | Slices 3–4: records in order; `reset()` clears, keeps reference |

### Modified files

| Path | Change |
|---|---|
| `src/model/log-record.ts` | Import `Attributes`; add `attributes?: Attributes` to `LogRecord` |

### Untouched (explicitly verified, not edited)

`src/capture/sources/console-source.ts`, `tests/integration/fault-isolation.test.ts`,
`tests/delivery/compressor.test.ts` — existing inline `LogRecord` constructors that must keep
compiling because the new field is optional.

## Acceptance gate

Run, in order; all must pass with no edits to any pre-existing file:

```
npm run typecheck      # tsc --noEmit — clean: Attributes resolves, LogRecord.attributes? typed, no any/as
npm test               # jest — full suite green (Phase 1/2/3 regression gate + new slices)
```

Targeted runs used while developing:

```
npx jest tests/model/log-record.test.ts     # slices 1–2: attributes present / optional
npx jest tests/support/fake-sink.test.ts     # slices 3–4: record + reset
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `src/types/attributes.ts` exports `Attributes = Record<string, unknown>`; used, not inlined | Slice 1 (import + use in `LogRecord`) |
| `LogRecord` has `attributes?: Attributes`; `kind`/`timestamp`/`context`/`message` unchanged | Slice 1 + final shape in `log-record.ts` |
| Existing inline `LogRecord` constructions still compile and pass unchanged | Slice 2 + Slice 5 (regression gate) |
| `FakeSink implements Sink`; `events` accumulates every `emit()`; `reset()` clears it | Slices 3–4 |
| `npm run build` / `npm run typecheck` clean | Acceptance gate (`typecheck`) — build unaffected (`tsup` ships `src/` only; no new runtime code) |
| All Phase 1/2/3 tests pass unchanged (spec #10) | Slice 5 + `npm test` |
| Strongly typed (no `any`/`as`), no comments, one thing per file | All four files reviewed against CLAUDE.md |

## Review Order

Read the change top-to-bottom (new type → model extension → test double → its tests):

1. `src/types/attributes.ts` — the named `Attributes` type everything else references
2. `src/model/log-record.ts` — `LogRecord` gains `attributes?: Attributes`
3. `tests/support/fake-sink.ts` — `FakeSink` recorder used by Issues 2–4
4. `tests/model/log-record.test.ts` — proves `attributes` carries values and stays optional
5. `tests/support/fake-sink.test.ts` — proves record-in-order and `reset()` behavior
