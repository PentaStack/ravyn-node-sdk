# Plan: Issue 2 — `BaseLogSource` + `ConsoleSource` refactor + `LogSource` contract suite

> Slice of [`../specs/phase-4-full-log-capture.md`](../specs/phase-4-full-log-capture.md).
> Issue: [`../issues/02-base-log-source-contract.md`](../issues/02-base-log-source-contract.md).
> Locked conventions: [`../issues/README.md`](../issues/README.md). Contract:
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §9 (capture layer), §18 (testing).
> Builds on Issue 1 ([`./issue-01-model-foundation-plan.md`](./issue-01-model-foundation-plan.md)).

## Context

### What Issue 1 shipped (committed, consumed here)

- `src/types/attributes.ts` — `export type Attributes = Record<string, unknown>`.
- `src/model/log-record.ts` — `LogRecord extends TelemetryEvent { kind: 'log'; message: string;
  attributes?: Attributes }`. **`source` is NOT yet present — Issue 2 adds it.**
- `tests/support/fake-sink.ts` — `FakeSink implements Sink` with `readonly events:
  TelemetryEvent[]`, `emit(event)`, `reset()`.
- `tests/support/fake-sink.test.ts`, `tests/model/log-record.test.ts` — already exist; **do not
  re-create**. They are touched only for the `source` breakage fix (Slice 1).

### Current shapes Issue 2 builds on (verbatim)

```ts
// src/capture/log-source.ts
export interface LogSource {
  readonly name: string;
  install(): void;
  dispose(): void;
}
```

```ts
// src/capture/sink.ts
export interface Sink { emit(event: TelemetryEvent): void; }
```

```ts
// src/foundation/clock.ts
export interface Clock { now(): number; }
```

```ts
// src/foundation/diagnostics.ts  (RELEVANT — there is NO warn() method today)
export class Diagnostics {
  private count = 0;
  constructor(
    private readonly enabled: boolean,
    private readonly write: (line: string) => void,
    private readonly secrets: readonly string[]
  ) {}
  record(error: unknown): void {
    this.count += 1;
    if (!this.enabled) return;
    this.write(this.redact(`[pentastack] ${this.describe(error)}\n`));
  }
  get errorCount(): number { return this.count; }
  private describe(error: unknown): string { /* Error.message or String(error) */ }
  private redact(line: string): string { /* replaces each secret with [REDACTED] */ }
}
```

```ts
// src/capture/sources/console-source.ts  (current — to be refactored)
export class ConsoleSource implements LogSource {
  readonly name = 'console';
  private original: typeof console.log | undefined;
  constructor(
    private readonly sink: Sink,
    private readonly clock: Clock,
    private readonly service: string,
    private readonly environment: string,
    private readonly diagnostics: Diagnostics
  ) {}
  install(): void { /* binds console.log, patches it, calls sink.emit via guard */ }
  dispose(): void { if (this.original) { console.log = this.original; this.original = undefined; } }
  private toLogRecord(parts: unknown[]): LogRecord {
    return { kind: 'log', timestamp: this.clock.now(),
      message: parts.map(String).join(' '),
      context: { service: this.service, environment: this.environment } };
  }
}
```

```ts
// tests/support/test-diagnostics.ts  (current — a FUNCTION, not a class)
export function testDiagnostics(): Diagnostics {
  return new Diagnostics(false, () => undefined, []);
}
```

### Two gaps between the issue text and the actual codebase (resolved in this plan)

The issue and spec snippets both call `this.diagnostics.warn(...)` and the task's contract
factory type references a `TestDiagnostics` with recordable warnings. **Neither exists yet.**
Issue 2 must close both gaps; they are in-scope because the issue's own snippet (`BaseLogSource`)
calls `warn` and the contract suite must assert the warning. See Key Design Decisions 1 and 4.

### Pass-through pipeline → `source` reaches the wire

`src/processing/pipeline.ts` is a pure pass-through (`run` iterates processors; Phase 4 has none
that drop/mutate). `Sdk.emit` runs the pipeline then `dispatcher.enqueue(processed)` unchanged.
Therefore once `ConsoleSource` emits `source: 'console'`, that field survives all the way into
the decoded `Envelope`. **Every integration test that asserts a decoded envelope with `toEqual`
must add `source: 'console'` to its expected events** (see breakage audit, Slice 1).

## Key design decisions

### 1. Add `warn(message: string)` to `Diagnostics` — do **not** reuse `record()`

**Chosen:** add a distinct `warn(message: string): void` method to `Diagnostics`. It writes a
`[pentastack]`-prefixed, redacted line through the same injected `write` channel, gated by
`enabled` exactly like `record`. It does **not** increment the internal-error `count`
(`errorCount` stays a fault counter, not a warning counter).

```ts
warn(message: string): void {
  if (!this.enabled) return;
  this.write(this.redact(`[pentastack] ${message}\n`));
}
```

**Rejected — `record(new Error(message))` for the double-install warning:** `record` is the
swallowed-fault path; it increments `errorCount`, the operator-facing internal-error metric
introduced in Phase 1. A double-install is an operator misconfiguration warning, not an SDK
fault — routing it through `record` would inflate `errorCount` and conflate two distinct
signals. The spec snippet explicitly writes `diagnostics.warn(...)`; honoring it keeps the
internal-error counter meaningful.

**Rejected — a brand-new `Warnings` collaborator:** over-engineered for one warning method;
`Diagnostics` already owns the "tell the operator something on the debug channel" responsibility
(enabled-gating, redaction, the `[pentastack]` prefix). Adding `warn` is the single-responsibility
extension, not a new class. One reason to change is preserved: "how we surface operator-facing
diagnostics."

**Redaction:** `warn` reuses the existing private `redact()` so a warning can never leak a
configured secret — required because `BaseLogSource` interpolates `this.name` into the message,
and future sources could carry sensitive-looking names. No new behavior, just reuse.

### 2. `BaseLogSource` is the Template Method base; `installed` is `private` to the base

**Chosen:** `abstract class BaseLogSource implements LogSource`. The five collaborators
(`sink`, `clock`, `service`, `environment`, `diagnostics`) are `protected readonly` constructor
parameters so subclasses (`ConsoleSource` now; Pino/Winston/Stdout in Issue 3/4) read them
without re-declaring. `name` is `abstract readonly` — each subclass supplies the literal. The
`installed` flag is `private` (not `protected`): subclasses must never touch lifecycle
bookkeeping; that is the whole point of the Template Method base. `install()`/`dispose()` are
**concrete and final in spirit** (the base owns the guard); subclasses fill only `doInstall()`
/ `doDispose()` (`protected abstract`).

```ts
install(): void {
  if (this.installed) {
    this.diagnostics.warn(`${this.name} source already installed — skipping`);
    return;
  }
  this.doInstall();
  this.installed = true;
}

dispose(): void {
  if (!this.installed) return;
  this.doDispose();
  this.installed = false;
}
```

**Rejected — keep `install`/`dispose` abstract and duplicate the guard per source:** that is
exactly the duplication this issue exists to remove (spec §Objective: "eliminates the
install/dispose bookkeeping scattered across each source"). The base owning the guard is the
single source of truth for the idempotence + double-install contract.

**Rejected — `protected installed`:** would let a subclass desync the flag from
`doInstall`/`doDispose`, defeating the invariant. Private is the stronger contract.

**Order of operations matters:** in `install()` the flag is set **after** `doInstall()` (so a
throwing `doInstall` leaves `installed = false` — but note `doInstall` is itself wrapped only by
the source's own `guard` where it patches a global; `ConsoleSource.doInstall` does the `console.log`
assignment which does not throw). In `dispose()` the flag is cleared **after** `doDispose()`. This
matches the spec snippet exactly.

### 3. `LogRecord.source: string` is **required**, added simultaneously with the only producer

**Chosen:** `source: string` (required, not `source?: string`). Required is the correct contract
— every record must name its origin (issue: "Every `LogRecord` must carry the name of the source
that produced it"). Making it required is only safe **in the same commit that updates the sole
producer** (`ConsoleSource.toLogRecord`) plus the handful of typed-`LogRecord` test constructors.
This is the "Issue 2 moment": TypeScript never sees a `LogRecord` missing `source`.

**Why not optional:** an optional `source?` would defer the breakage but leave the model
permanently lax — records could ship with no origin, defeating the field's purpose and the Phase-8
end-state (`ARCHITECTURE.md` §7 draws `source` required). The whole reason Issue 1 deferred
`source` to Issue 2 (see issue-01 plan §"What this issue ships … out of scope") was to add it
required exactly here, with the producer.

`source: string` (not a `SourceName` literal union) for Phase 4 — Pino/Winston/Stdout sources
land in Issues 3/4 and each sets its own literal (`'pino'`, `'winston'`, `'stdout'`); a closed
union would have to be edited in every issue. `string` keeps the model open behind the port
(role-based: the *value* is the role name); tightening to a union is a Phase-8/9 concern noted at
doc-sync, consistent with how `level` is deferred.

### 4. `TestDiagnostics` class records warnings; the contract factory returns it

**Chosen:** introduce a `TestDiagnostics` **class** in `tests/support/test-diagnostics.ts`
alongside the existing `testDiagnostics()` function (keep the function — five existing test files
import it; do not break them). `TestDiagnostics` extends `Diagnostics`, constructed with
`enabled = true` and a capturing `write` that appends every emitted line to a `readonly lines:
string[]`, exposing `warnings` (the recorded lines) for assertions.

```ts
export class TestDiagnostics extends Diagnostics {
  readonly lines: string[] = [];
  constructor() {
    super(true, (line) => this.lines.push(line), []);
  }
  get warnings(): readonly string[] {
    return this.lines;
  }
}
```

**Why extend, capturing via `write`:** `Diagnostics.warn` (Decision 1) only emits when
`enabled` and routes through the injected `write`. The least-invasive way to observe a warning is
to *be* a real `Diagnostics` with `enabled = true` and a `write` that records — no new method on
the production class beyond `warn` itself, and the contract suite asserts the actual production
warning path (not a mock). `lines` captures everything the diagnostics emit; for Issue 2 only
`warn` is exercised in the contract suite, so `warnings` === the double-install warning lines.

> `this.lines.push` inside the `super(...)` arg: the arrow closes over `this`; `lines` is
> initialized by the field initializer which runs after `super()` in TS. To avoid a
> use-before-init hazard, initialize `lines` via a constructor body assignment is **not**
> needed — the `write` callback is only ever *called later* (on `warn`/`record`), never during
> `super()`, so `this.lines` is defined by the time any line is pushed. (No diagnostic line is
> emitted during construction.) Verified against `Diagnostics` — neither constructor nor field
> setup calls `write`.

**Rejected — a capturing `write` passed to the bare `Diagnostics` constructor inline in each
test:** works but duplicates the capture wiring across the contract suite and every source test;
the task's factory type explicitly names `TestDiagnostics`. One named test double, reused.

**Rejected — `jest.fn()` spy on `warn`:** the contract is "exactly one warning line emitted",
observable on the real `enabled` channel; a spy would test the call, not the operator-visible
output, and would not catch a `warn` that no-ops because `enabled` was wrong.

### 5. Contract suite triggers the source via a **factory-supplied trigger**, not a hard-coded `console.log`

**Chosen:** `describeLogSourceContract(name, factory)` where the factory returns `{ source,
sink, diagnostics, trigger }`. The `trigger: () => void` is the source-specific way to produce
one log event (for `ConsoleSource`: `() => console.log('x')`). The four shared assertions call
`source.install()` / `source.dispose()` / `trigger()` and inspect `sink.events` and
`diagnostics.warnings`. This keeps the suite library-agnostic so Issues 3/4 reuse it verbatim
(`PinoSource` trigger = `source.write(jsonLine)`; `WinstonSource` trigger = `source.log(info,
cb)`; `StdoutSource` trigger = `process.stdout.write('x\n')`).

**Factory shape (final):**

```ts
interface LogSourceUnderTest {
  source: LogSource;
  sink: FakeSink;
  diagnostics: TestDiagnostics;
  trigger: () => void;
}
type LogSourceFactory = () => LogSourceUnderTest;
```

> The task brief names the factory return as `{ source; sink; diagnostics }`. The suite also
> needs a per-source way to *emit* an event; `trigger` is that fourth field. Without it the suite
> could only test `ConsoleSource` (hard-coding `console.log`), defeating "run the same suite
> against Pino/Winston/Stdout." `trigger` is the minimal addition that makes the suite reusable
> and is the cleaner contract than hard-coding the global.

**Console-restore hygiene:** the `ConsoleSource` contract leg patches the global `console.log`.
The contract test file wraps each run with `beforeEach`/`afterEach` capturing and restoring
`console.log` (mirroring `tests/integration/log-line.test.ts`), so a failing assertion never
leaves `console.log` patched for the next test file. The factory creates a **fresh** source +
`FakeSink` + `TestDiagnostics` per `describe` so the four assertions do not share state.

### 6. `ConsoleSource.toLogRecord` adds `source: this.name` and `attributes: undefined`

**Chosen:** `toLogRecord` returns the frozen record with `source: this.name` (yields `'console'`)
and `attributes: undefined` (console produces a plain message, no structured fields). The
`Object.freeze` is per the spec Boundaries ("`LogRecord` objects are frozen value objects").

> **Current `ConsoleSource` does not `Object.freeze`** its record (see verbatim above — it
> returns a plain object literal). The spec mandates frozen records for Phase 4 sources. Adding
> `Object.freeze` here is a small, in-scope hardening consistent with the spec snippets for
> Pino/Winston/Stdout. It does not change observable behavior (the record is read-only at rest
> anyway) and the integration `toEqual` assertions compare structurally, unaffected by freezing.

`source: this.name` (not the literal `'console'`) so the value is derived from the single
`name = 'console'` declaration — no duplicate string literal, role-based.

## Exact typed interfaces / signatures (final shapes)

### `src/foundation/diagnostics.ts` (MODIFIED — add `warn`)

Add one method; everything else unchanged:

```ts
warn(message: string): void {
  if (!this.enabled) {
    return;
  }
  this.write(this.redact(`[pentastack] ${message}\n`));
}
```

(`record`, `errorCount`, `describe`, `redact`, constructor — untouched. `warn` does not touch
`count`.)

### `src/model/log-record.ts` (MODIFIED — add required `source`)

```ts
import { Attributes } from '../types/attributes';
import { TelemetryEvent } from './telemetry-event';

export interface LogRecord extends TelemetryEvent {
  kind: 'log';
  source: string;
  message: string;
  attributes?: Attributes;
}
```

(`source: string` added required; `attributes?` from Issue 1 unchanged.)

### `src/capture/base-log-source.ts` (NEW)

```ts
import { Clock } from '../foundation/clock';
import { Diagnostics } from '../foundation/diagnostics';
import { LogSource } from './log-source';
import { Sink } from './sink';

export abstract class BaseLogSource implements LogSource {
  abstract readonly name: string;
  private installed = false;

  constructor(
    protected readonly sink: Sink,
    protected readonly clock: Clock,
    protected readonly service: string,
    protected readonly environment: string,
    protected readonly diagnostics: Diagnostics
  ) {}

  install(): void {
    if (this.installed) {
      this.diagnostics.warn(`${this.name} source already installed — skipping`);
      return;
    }
    this.doInstall();
    this.installed = true;
  }

  dispose(): void {
    if (!this.installed) {
      return;
    }
    this.doDispose();
    this.installed = false;
  }

  protected abstract doInstall(): void;
  protected abstract doDispose(): void;
}
```

### `src/capture/sources/console-source.ts` (REFACTORED — extends `BaseLogSource`)

```ts
import { guard } from '../../foundation/guard';
import { LogRecord } from '../../model/log-record';
import { BaseLogSource } from '../base-log-source';

export class ConsoleSource extends BaseLogSource {
  readonly name = 'console';
  private original: typeof console.log | undefined;

  protected doInstall(): void {
    const original = console.log.bind(console);
    this.original = original;
    console.log = (...parts: unknown[]): void => {
      guard(
        () => this.sink.emit(this.toLogRecord(parts)),
        (error) => this.diagnostics.record(error)
      );
      original(...parts);
    };
  }

  protected doDispose(): void {
    if (this.original) {
      console.log = this.original;
      this.original = undefined;
    }
  }

  private toLogRecord(parts: unknown[]): LogRecord {
    return Object.freeze({
      kind: 'log',
      source: this.name,
      timestamp: this.clock.now(),
      message: parts.map((part) => String(part)).join(' '),
      attributes: undefined,
      context: { service: this.service, environment: this.environment },
    });
  }
}
```

Removed: the `Clock`/`Diagnostics`/`Sink` imports and the explicit constructor (now inherited);
the `implements LogSource`; the public `install`/`dispose`. `sink`/`clock`/`service`/
`environment`/`diagnostics` are reached via the `protected readonly` base fields. The `original`
bookkeeping stays here (it is `console.log`-specific, not lifecycle state).

> `Object.freeze({...})` returns `Readonly<T>`, assignable to `LogRecord` (a frozen object is
> still structurally a `LogRecord`). No `as`, no `any`. `attributes: undefined` is valid because
> `exactOptionalPropertyTypes` is off (per issue-01 plan §Toolchain facts) — an explicit
> `undefined` satisfies `attributes?: Attributes`.

### `tests/support/test-diagnostics.ts` (MODIFIED — add `TestDiagnostics` class; keep function)

```ts
import { Diagnostics } from '../../src/foundation/diagnostics';

export function testDiagnostics(): Diagnostics {
  return new Diagnostics(false, () => undefined, []);
}

export class TestDiagnostics extends Diagnostics {
  readonly lines: string[] = [];

  constructor() {
    super(true, (line) => this.lines.push(line), []);
  }

  get warnings(): readonly string[] {
    return this.lines;
  }
}
```

(Existing `testDiagnostics()` untouched — five files import it. New class added below it.)

### `tests/capture/log-source-contract.test.ts` (NEW — shared suite + ConsoleSource leg)

```ts
import { LogSource } from '../../src/capture/log-source';
import { ConsoleSource } from '../../src/capture/sources/console-source';
import { FakeClock } from '../support/fake-clock';
import { FakeSink } from '../support/fake-sink';
import { TestDiagnostics } from '../support/test-diagnostics';

interface LogSourceUnderTest {
  source: LogSource;
  sink: FakeSink;
  diagnostics: TestDiagnostics;
  trigger: () => void;
}

export function describeLogSourceContract(
  name: string,
  factory: () => LogSourceUnderTest
): void {
  describe(`${name} — LogSource contract`, () => {
    // four shared assertions (see TDD slices 4–7)
  });
}

describe('ConsoleSource', () => {
  let originalConsoleLog: typeof console.log;
  beforeEach(() => { originalConsoleLog = console.log; });
  afterEach(() => { console.log = originalConsoleLog; });

  describeLogSourceContract('ConsoleSource', () => {
    const sink = new FakeSink();
    const diagnostics = new TestDiagnostics();
    const source = new ConsoleSource(
      sink,
      new FakeClock(1000),
      'checkout',
      'test',
      diagnostics
    );
    return { source, sink, diagnostics, trigger: () => console.log('x') };
  });
});
```

> `describeLogSourceContract` is `export`ed so Issues 3/4 import it from this file. The factory is
> called once per `describe` block; each call returns a fresh source/sink/diagnostics so the four
> assertions inside the suite do not bleed state. (If a single shared instance across the four
> assertions proves leaky, the suite calls `sink.reset()` between assertions — decided in Slice
> 7's refactor.)

## TDD sequence (red → green → refactor; typecheck clean after every slice)

Ordering constraint: `source: string` becomes required the instant `ConsoleSource` produces it,
and `ConsoleSource` cannot `extends BaseLogSource` until `BaseLogSource` exists. So the order is:
**(1) breakage fix + producer wiring as one atomic typecheck-clean step** is impossible to split
without a red typecheck — therefore Slice 1 lands `source` on the model, the `ConsoleSource`
producer, **and** every typed-`LogRecord` fixture together, behind `BaseLogSource` which must
exist first. Concretely: Slice 1 = `BaseLogSource` (no producer yet, typecheck clean); Slice 2 =
flip `ConsoleSource` to extend it + add required `source` + fix all `LogRecord` constructors and
`toEqual` expectations in one commit (the only point where typecheck is briefly red mid-edit, green
at slice end); Slices 3–7 = `warn` + the contract suite. This keeps each *slice boundary* green.

> Determinism: `FakeClock`, `FakeSink`, `TestDiagnostics` only. No real network, no real timers.
> `jest.config.cjs` uses `roots: ['<rootDir>/tests']` + `testMatch: ['**/*.test.ts']`, so the new
> `tests/capture/` dir is picked up automatically (same as `tests/model/` in Issue 1).

---

### Slice 1 — `BaseLogSource` exists with the install/dispose Template Method guard

**RED.** Add `tests/capture/base-log-source.test.ts` with a tiny concrete `FakeLogSource extends
BaseLogSource` (records `doInstall`/`doDispose` call counts):

- `install()` calls `doInstall()` once and sets installed.
- `install()` twice → `doInstall()` called once, `diagnostics.warnings` has length 1.
- `dispose()` after install → `doDispose()` called once.
- `dispose()` when never installed → `doDispose()` not called, no throw.
- `dispose()` then `install()` again → `doInstall()` called a second time (re-enable).

Run `npx jest tests/capture/base-log-source.test.ts` → **fails to compile**: `base-log-source.ts`
and `TestDiagnostics` and `Diagnostics.warn` do not exist.

**GREEN.**
1. Add `warn(message: string)` to `src/foundation/diagnostics.ts` (Decision 1 shape).
2. Add `TestDiagnostics` class to `tests/support/test-diagnostics.ts` (Decision 4 shape).
3. Create `src/capture/base-log-source.ts` (Decision 2 shape).
Re-run → **passes**. (This slice does not touch `LogRecord` or `ConsoleSource` — typecheck stays
clean because nothing yet produces a `source`-less `LogRecord` against a required field.)

**REFACTOR.** None.

---

### Slice 2 — `LogRecord.source` required; `ConsoleSource` extends `BaseLogSource`; all `LogRecord` constructors fixed

This is the atomic "Issue 2 moment." Do the model change, the producer change, and every
fixture/assertion fix together so the slice ends typecheck-green.

**RED (the breakage signal).** Add `source: string` to `src/model/log-record.ts`. Run
`npm run typecheck` → **fails** at every typed-`LogRecord` construction missing `source`:
- `src/capture/sources/console-source.ts` (the producer)
- `tests/delivery/compressor.test.ts:19` (`const record: LogRecord`)
- `tests/integration/fault-isolation.test.ts:46` (`logRecord(): LogRecord`)
- `tests/support/fake-sink.test.ts:4` (`logRecord(message): LogRecord`)
- `tests/model/log-record.test.ts:7,19` (two `const record: LogRecord`)

This red typecheck **is** the proof that `source` is required and that the audit is complete.

**GREEN.**
1. Refactor `src/capture/sources/console-source.ts` to `extends BaseLogSource` with
   `doInstall`/`doDispose`/`toLogRecord` (Decision 6 shape), `toLogRecord` setting
   `source: this.name` + `attributes: undefined`, frozen.
2. Add `source: 'console'` to each typed-`LogRecord` fixture above. (They are not produced by a
   real source, so a literal `'console'` is correct and harmless — they represent a logged line.)
3. Fix the `toEqual` **assertion** expectations against decoded envelopes (these compare the
   record `ConsoleSource` actually emitted, which now carries `source: 'console'`):
   - `tests/integration/log-line.test.ts` — two `toEqual` blocks (lines ~42, ~81): add
     `source: 'console'` to each expected event.
   - `tests/integration/flush.test.ts` — one `toEqual` (line ~39): add `source: 'console'`.
   - `tests/integration/shutdown-flush.test.ts` — one `toEqual` with **two** events (lines ~46
     onward, `'one'` and `'two'`): add `source: 'console'` to both.
   - `tests/integration/interval-flush.test.ts` — one `toEqual` (line ~46): add `source: 'console'`.

> **Not breakages — do NOT touch (typed `TelemetryEvent`, which has no `source`):**
> `tests/delivery/event-queue.test.ts:4` (`event(): TelemetryEvent`),
> `tests/delivery/dispatcher.test.ts:16` (`event(): TelemetryEvent`),
> `tests/delivery/compressor.test.ts:75` (inline `dispatcher.enqueue({...})` widened to
> `TelemetryEvent`), `tests/integration/fault-isolation.test.ts:28` (`process(): TelemetryEvent`).
> These construct `{ kind: 'log', timestamp, context }` as `TelemetryEvent` and remain valid
> because `source` lives on `LogRecord`, not the base event. Adding `source` to them would be
> wrong (they are not `LogRecord`s).

Run `npm run typecheck` → **clean**; `npm test` → **green** (integration `toEqual`s now match the
`source`-carrying records).

**REFACTOR.** Confirm `ConsoleSource` no longer imports `Clock`/`Diagnostics`/`Sink`/`LogSource`
directly (they come via the base) and has no `install`/`dispose`/constructor of its own.

---

### Slice 3 — Contract assertion: `install()` then trigger reaches the `Sink`

First of the four shared assertions, written **inside** `describeLogSourceContract` and exercised
via the `ConsoleSource` leg.

**RED.** Create `tests/capture/log-source-contract.test.ts` with the suite skeleton (Decision 5)
and the first assertion:

```ts
it('captures a triggered log after install()', () => {
  const { source, sink, trigger } = factory();
  source.install();
  trigger();
  expect(sink.events).toHaveLength(1);
  expect(sink.events[0]).toMatchObject({ kind: 'log', source: name.toLowerCase() });
});
```

(For `ConsoleSource`, `name.toLowerCase()` === `'console'` === the source name; Issue 3/4 pass
matching names. Alternatively assert `source: (source as LogSource).name` — avoid the cast; assert
the literal `'console'` is fine since the suite knows its subject via `name`.)

Run → **fails to compile** until the file/suite exists; once it compiles, **passes** for
ConsoleSource (Slice 2 made `console.log` capture work via the base).

> `sink.events[0]` is `TelemetryEvent | undefined` under `noUncheckedIndexedAccess`;
> `toMatchObject` tolerates it — no `as`.

**GREEN.** Suite skeleton + this assertion (no `src/` change — Slice 2 already wired capture).

**REFACTOR.** None yet.

---

### Slice 4 — Contract assertion: double `install()` warns once and does not double-register

**RED.** Add to the suite:

```ts
it('warns once and does not double-register on a second install()', () => {
  const { source, sink, diagnostics, trigger } = factory();
  source.install();
  source.install();
  trigger();
  expect(sink.events).toHaveLength(1);
  expect(diagnostics.warnings).toHaveLength(1);
});
```

Run → **passes** (BaseLogSource guard returns early on the second install and calls
`diagnostics.warn` exactly once; `TestDiagnostics.warnings` captures the single line).

**GREEN.** No `src/` change — the guard from Slice 1 + `warn` from Slice 1 already satisfy it.

**REFACTOR.** None.

---

### Slice 5 — Contract assertion: `dispose()` stops capture

**RED.** Add to the suite:

```ts
it('stops capturing after dispose()', () => {
  const { source, sink, trigger } = factory();
  source.install();
  source.dispose();
  trigger();
  expect(sink.events).toHaveLength(0);
});
```

Run → **passes** (`doDispose` restores `console.log`; the trigger no longer reaches the sink).

**GREEN.** No `src/` change.

**REFACTOR.** None.

---

### Slice 6 — Contract assertion: `dispose()` then `install()` re-enables capture

**RED.** Add to the suite:

```ts
it('re-enables capture after dispose() then install()', () => {
  const { source, sink, trigger } = factory();
  source.install();
  source.dispose();
  source.install();
  trigger();
  expect(sink.events).toHaveLength(1);
});
```

Run → **passes** (the base clears `installed` on dispose, so the second `install()` runs
`doInstall` again).

**GREEN.** No `src/` change.

**REFACTOR.** None.

---

### Slice 7 — Wire the `ConsoleSource` leg + restore hygiene; full regression gate

**RED/GREEN.** Ensure the `ConsoleSource` `describe` block (Decision 5) calls
`describeLogSourceContract('ConsoleSource', factory)` with the `console.log` trigger, wrapped in
`beforeEach`/`afterEach` that save and restore `console.log`. Confirm all four assertions pass for
ConsoleSource via `npx jest tests/capture/log-source-contract.test.ts`.

**REFACTOR.** If the four assertions share one factory instance and state bleeds (e.g. events from
a prior assertion linger), switch the factory to construct fresh instances per call (already the
default in Decision 5) or insert `sink.reset()` at each assertion's start. Decide here based on the
observed green/red; prefer fresh-per-call (no shared mutable state).

**Regression gate (not a new test):** `npm run typecheck` then `npm test`. The full Phase 1/2/3
suite must pass. Spot-confirm the four `TelemetryEvent`-typed fixtures were **not** edited and that
`tests/foundation/diagnostics.test.ts` still passes (the new `warn` method does not touch
`errorCount`, so its existing assertions hold).

## File list

### New files

| Path | Contents |
|---|---|
| `src/capture/base-log-source.ts` | `abstract BaseLogSource implements LogSource` — Template Method install/dispose + `doInstall`/`doDispose` |
| `tests/capture/base-log-source.test.ts` | Slice 1 — base guard: install/dispose idempotence, double-install warn, re-enable |
| `tests/capture/log-source-contract.test.ts` | Slices 3–7 — exported `describeLogSourceContract` + ConsoleSource leg (four assertions) |

### Modified files

| Path | Change (lines) |
|---|---|
| `src/foundation/diagnostics.ts` | Add `warn(message: string): void` (enabled-gated, redacted, no `count` bump) |
| `src/model/log-record.ts` | Add `source: string;` (required) to `LogRecord` |
| `src/capture/sources/console-source.ts` | `extends BaseLogSource`; remove own ctor/`install`/`dispose`/`implements`; `doInstall`/`doDispose`; `toLogRecord` adds `source: this.name`, `attributes: undefined`, `Object.freeze` |
| `tests/support/test-diagnostics.ts` | Add `TestDiagnostics` class (keep `testDiagnostics()` function) |
| `tests/delivery/compressor.test.ts` | Line 19 `const record: LogRecord` — add `source: 'console'` |
| `tests/integration/fault-isolation.test.ts` | Line 46 `logRecord(): LogRecord` — add `source: 'console'` |
| `tests/support/fake-sink.test.ts` | Line 4 `logRecord(message): LogRecord` — add `source: 'console'` |
| `tests/model/log-record.test.ts` | Lines 7 & 19 `const record: LogRecord` — add `source: 'console'` to both |
| `tests/integration/log-line.test.ts` | Two `toEqual` expected events (~42, ~81) — add `source: 'console'` |
| `tests/integration/flush.test.ts` | One `toEqual` expected event (~39) — add `source: 'console'` |
| `tests/integration/shutdown-flush.test.ts` | One `toEqual` with two expected events (~46+) — add `source: 'console'` to both |
| `tests/integration/interval-flush.test.ts` | One `toEqual` expected event (~46) — add `source: 'console'` |

### Untouched (explicitly verified — typed `TelemetryEvent`, NOT `LogRecord`)

`tests/delivery/event-queue.test.ts` (line 4), `tests/delivery/dispatcher.test.ts` (line 16),
`tests/delivery/compressor.test.ts` (line 75 inline `enqueue`),
`tests/integration/fault-isolation.test.ts` (line 28 `ThrowingProcessor.process`). These build
`TelemetryEvent`s; `source` lives on `LogRecord`, so they neither break nor need `source`.

## Acceptance gate

Run, in order; all must pass:

```
npm run typecheck      # tsc --noEmit — source required, all producers/fixtures set it, no any/as
npm test               # jest — full suite green (Phase 1/2/3 regression + new base/contract specs)
npm run build          # tsup — ESM + CJS + .d.ts clean (no new runtime deps)
```

Targeted runs used while developing:

```
npx jest tests/capture/base-log-source.test.ts        # Slice 1 — base guard
npx jest tests/capture/log-source-contract.test.ts    # Slices 3–7 — four contract assertions (ConsoleSource)
npx jest tests/foundation/diagnostics.test.ts          # warn() does not perturb errorCount
npx jest tests/integration                             # all toEqual envelopes now carry source: 'console'
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `base-log-source.ts` exports `BaseLogSource`; double-install warns + returns without re-`doInstall` | Slice 1 (`base-log-source.test.ts`) + Decision 2 shape |
| `LogRecord` has required `source: string`; all existing `LogRecord` constructions compile with it set — spec #8 | Slice 2 RED typecheck (proves required) + GREEN fixes every site |
| `ConsoleSource` extends `BaseLogSource`; own `original`/`installed` lifecycle gone; behavior identical (line reaches `Sink`, `console.log` still fires) — spec #10 | Slice 2 refactor + Slices 3/5 (capture + original-write preserved via `original(...parts)`) + integration regression |
| `describeLogSourceContract` exists; four behavioral assertions pass for `ConsoleSource` — spec #2 (partial) | Slices 3–7 |
| `FakeSink` used throughout; no in-test Sink mocks | Decision 5 factory + all contract/base tests use `FakeSink` |
| `npm run build` / `npm run typecheck` clean — spec #1 | Acceptance gate (typecheck + build; no runtime dep added) |
| All Phase 1/2/3 tests pass unchanged — spec #10 | Slice 2 GREEN (`toEqual` fixes) + Slice 7 regression gate |
| Strongly typed (no `any`/`as`), no comments, one thing per file | All new/modified files reviewed vs CLAUDE.md |

> **Doc-sync note (flag, do not act here):** `ARCHITECTURE.md` §7 draws `LogRecord.source` as a
> `SourceName` literal union and §8's `LogSource` diagram shows `install(sink)`. Phase 4 uses
> `source: string` (open behind the port; tighten in Phase 8/9) and `install(): void` with
> constructor DI (README locked convention 6). Record both as known, sequenced divergences at the
> Phase 4 doc-sync step — consistent with the issue-01 plan's §7 note on `level`/required-`source`.

## Review Order

Read the change top-to-bottom (foundation → model → base → leaf source → test doubles → suites):

1. `src/foundation/diagnostics.ts` — new `warn(message)` the base uses for the double-install warning
2. `src/model/log-record.ts` — `LogRecord` gains required `source: string`
3. `src/capture/base-log-source.ts` — Template Method install/dispose guard + `doInstall`/`doDispose`
4. `src/capture/sources/console-source.ts` — `ConsoleSource` refactored to extend the base; emits `source`
5. `tests/support/test-diagnostics.ts` — `TestDiagnostics` records warnings for the contract suite
6. `tests/capture/base-log-source.test.ts` — proves the base guard + warn-once + re-enable
7. `tests/capture/log-source-contract.test.ts` — `describeLogSourceContract` + ConsoleSource leg (four assertions)
8. `tests/model/log-record.test.ts` — `source` added to the two typed records
9. `tests/support/fake-sink.test.ts` — `source` added to the `logRecord` helper
10. `tests/delivery/compressor.test.ts` — `source` added to the typed `record`
11. `tests/integration/fault-isolation.test.ts` — `source` added to the `logRecord` helper
12. `tests/integration/log-line.test.ts` — `source: 'console'` in both `toEqual` envelopes
13. `tests/integration/flush.test.ts` — `source: 'console'` in the `toEqual` envelope
14. `tests/integration/shutdown-flush.test.ts` — `source: 'console'` in both expected events
15. `tests/integration/interval-flush.test.ts` — `source: 'console'` in the `toEqual` envelope
