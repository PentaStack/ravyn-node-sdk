# Plan: Issue 1 — `PiiRedactor` + `pii` config + pipeline wiring

> Slice of [`../specs/phase-8-processing-security.md`](../specs/phase-8-processing-security.md).
> Issue: [`../issues/01-pii-redactor-config-wiring.md`](../issues/01-pii-redactor-config-wiring.md).
> Contract: [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §10 (processing layer), §15
> (config), §18 (testing). Format mirrors
> [`../../phase-5/plans/issue-02-context-enricher-plan.md`](../../phase-5/plans/issue-02-context-enricher-plan.md).
> **Security gate** — first real `PiiRedactor`; nothing unredacted reaches the `EventQueue` after this.

## Context

`ContextEnricher` (Phase 5) is the only processor in the pipeline today. This issue adds the second
stage — `PiiRedactor`, immediately after it. The relevant slice, **verbatim from disk**:

```ts
// src/processing/processor.ts
export interface Processor { process(event: TelemetryEvent): TelemetryEvent | null; }

// src/model/telemetry-event.ts
export type Kind = 'log' | 'error' | 'trace' | 'metric';
export interface TelemetryEvent { kind: Kind; timestamp: number; context: EventContext; }

// src/model/log-record.ts
export interface LogRecord extends TelemetryEvent {
  kind: 'log'; source: string; message: string; attributes?: Attributes;
}

// src/types/attributes.ts
export type Attributes = Record<string, unknown>;

// src/config/options.ts  — SdkOptions { dsn; service?; environment?; release?; enabled?; debug?; transport?; sampling?; metrics? }
// src/config/config.ts   — SdkConfig  { dsn; service; environment; release?; enabled; debug; transport; sampling?; metrics? }
```

`resolveConfig` already uses the conditional-spread + `Object.freeze` idiom (`src/config/resolve-config.ts`),
and `transportDefaults` is the precedent for a frozen constant typed as its config type. The `pii`
block follows both. `createSdk` builds the pipeline at `src/sdk.ts:203`:

```ts
const pipeline = new Pipeline([contextEnricher]);   // becomes [contextEnricher, piiRedactor]
```

**Toolchain facts that shape this plan** (same as Phase 5): `strict`, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes` **off** → conditional spread (`...(cond && {k})`) yields key-present-or-
absent, never `k: undefined`. Jest `roots: ['<rootDir>/tests']` + `testMatch: ['**/*.test.ts']`
auto-discovers new test files in existing `tests/config/` and `tests/processing/`; net-new
`tests/model/` / `tests/foundation/` are likewise auto-discovered. No config change.

## What this ships (and deliberately does not)

Ships: 2 constants/config-shape files, 1 config-shape edit, 1 resolve edit, 2 type guards, 1
processor, 1 one-line wiring edit, 4 test files.

| New | Role |
|---|---|
| `src/constants/redaction-defaults.ts` | `redactionDefaults: readonly string[]` — default sensitive field names (lowercase) |
| `src/config/pii-options.ts` | `PiiOptions { fields?: string[]; redactDefaults?: boolean }` |
| `src/model/is-log-record.ts` | `isLogRecord(event): event is LogRecord` |
| `src/foundation/is-plain-object.ts` | `isPlainObject(value): value is Record<string, unknown>` |
| `src/processing/pii-redactor.ts` | `PiiRedactor implements Processor` — masks by field name, recursive, frozen |
| `tests/config/resolve-config-pii.test.ts` | redact resolution (defaults ⊕ fields, `redactDefaults` true/false) |
| `tests/model/is-log-record.test.ts` | guard narrows on `kind` |
| `tests/foundation/is-plain-object.test.ts` | guard rejects null/array/primitive |
| `tests/processing/pii-redactor.test.ts` | redaction behavior + frozen/no-mutate + pass-through |

| Modified | Change |
|---|---|
| `src/config/options.ts` | add `pii?: PiiOptions` |
| `src/config/config.ts` | add `redact: readonly string[]` (resolved, **non-optional**) |
| `src/config/resolve-config.ts` | resolve + freeze `redact` |
| `src/sdk.ts` | `new Pipeline([contextEnricher, new PiiRedactor(config.redact)])` (one line) |

**Out of scope** (later Phase-8 issues): `LevelFilter`, `RateSampler`, TLS enforcement,
redaction by *value pattern* (regex on values) — this issue is **field-name** redaction only.

## Key design decisions

### 1. `redact` is non-optional resolved config — always a (possibly empty) frozen array

`SdkConfig.redact: readonly string[]`, not `redact?`. `resolveConfig` always produces a concrete
list (defaults, or `pii.fields`, or `[]`), so the type carries no nullable the consumer must guard.
`PiiRedactor(config.redact)` always receives a real array. Matches "no unnecessary nullables".

### 2. Redact resolution — `redactDefaults !== false` includes defaults

```ts
redact: Object.freeze(
  options.pii?.redactDefaults === false
    ? [...(options.pii?.fields ?? [])]
    : [...redactionDefaults, ...(options.pii?.fields ?? [])],
),
```

`redactDefaults` is `boolean | undefined`. Only an **explicit** `false` drops the defaults; `undefined`
(no `pii` block, or `pii` with no `redactDefaults`) and explicit `true` both keep them. Custom
`fields` are always appended. Frozen — immutability at rest (principle 5).

### 3. Field matching is case-insensitive via a lowercased `ReadonlySet`

Constructor lowercases the injected list into a `ReadonlySet<string>`; each object key is lowercased
before `set.has(...)`. So `Authorization`, `AUTHORIZATION`, `authorization` all match the one default
`authorization`. Set membership is O(1) per key — cheap on the hot path. `ReadonlySet` over `Set`
because the redactor never mutates it after construction.

### 4. Match is by **key**, not value — a matched key redacts whatever it holds

If a key matches, its value becomes `'[REDACTED]'` regardless of type (string, object, array). Only
**non-matching** keys recurse into their values. This is the issue's contract ("a key matching the
field set → `'[REDACTED]'`") and prevents an attacker hiding a secret inside `authorization: { raw:
... }` from leaking the nested value.

### 5. Pass-through is the **same reference**; redaction is a **new frozen** object

Non-log events and logs without `attributes` return `event` unchanged (same ref — nothing to do, no
allocation). When `attributes` is present, return `Object.freeze({ ...event, attributes: <new frozen
tree> })` — a new event, new attributes, every nested object/array frozen, input never mutated
(principles 1 & 5). Distinguishing "same ref on pass-through" vs "new ref on redact" is asserted
directly (Slices 8, 12).

### 6. Two tiny type guards instead of `as` — narrowing stays compiler-checked

`isLogRecord` (`kind === 'log'` → narrows to `LogRecord`, exposing `attributes`) and `isPlainObject`
(`typeof === 'object' && !== null && !Array.isArray` → narrows to `Record<string, unknown>` so keys
are enumerable without a cast). Both are one-line, single-responsibility files. They are *why* the
redactor needs no `as` (zero-tolerance rule).

### 7. Wiring is one line — `PiiRedactor` after `ContextEnricher`, `§10` order preserved

`new Pipeline([contextEnricher, new PiiRedactor(config.redact)])`. Enricher first (stamps context),
redactor second (masks attributes) — exactly the §10 order. The redactor is built inline at the
composition root (`createSdk`); no `Sdk` change, no forward reference.

## Exact typed interfaces / signatures (final shapes)

```ts
// src/constants/redaction-defaults.ts
export const redactionDefaults: readonly string[] = Object.freeze([
  'password', 'passwd', 'token', 'access-token', 'refresh-token', 'secret',
  'client-secret', 'authorization', 'cookie', 'set-cookie', 'apikey', 'api-key', 'x-api-key',
]);

// src/config/pii-options.ts
export interface PiiOptions { fields?: string[]; redactDefaults?: boolean; }

// src/config/options.ts   (add)  pii?: PiiOptions;
// src/config/config.ts    (add)  redact: readonly string[];

// src/model/is-log-record.ts
import { LogRecord } from './log-record';
import { TelemetryEvent } from './telemetry-event';
export function isLogRecord(event: TelemetryEvent): event is LogRecord {
  return event.kind === 'log';
}

// src/foundation/is-plain-object.ts
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// src/processing/pii-redactor.ts
import { isPlainObject } from '../foundation/is-plain-object';
import { isLogRecord } from '../model/is-log-record';
import { TelemetryEvent } from '../model/telemetry-event';
import { Attributes } from '../types/attributes';
import { Processor } from './processor';

export class PiiRedactor implements Processor {
  private readonly fields: ReadonlySet<string>;

  constructor(fields: readonly string[]) {
    this.fields = new Set(fields.map((field) => field.toLowerCase()));
  }

  process(event: TelemetryEvent): TelemetryEvent {
    if (!isLogRecord(event) || event.attributes === undefined) {
      return event;
    }
    return Object.freeze({ ...event, attributes: this.redactObject(event.attributes) });
  }

  private redactObject(input: Attributes): Attributes {
    const output: Attributes = {};
    for (const [key, value] of Object.entries(input)) {
      output[key] = this.fields.has(key.toLowerCase())
        ? '[REDACTED]'
        : this.redactValue(value);
    }
    return Object.freeze(output);
  }

  private redactValue(value: unknown): unknown {
    if (Array.isArray(value)) {
      return Object.freeze(value.map((element) => this.redactValue(element)));
    }
    if (isPlainObject(value)) {
      return this.redactObject(value);
    }
    return value;
  }
}
```

(`process` returns the narrower non-null `TelemetryEvent` — valid `Processor`, same precedent as
`ContextEnricher`. No `any`, no `as`, no comments, one thing per file.)

## TDD sequence (red → green → refactor; typecheck clean at every slice boundary)

> Determinism: the redactor touches no time, randomness, network, or process state — its only input
> is the event. No `FakeClock`, no OTel setup. Config tests call `resolveConfig` directly. Build the
> guards and config first (the redactor depends on both), then the redactor, then wiring + E2E.

### Group A — `redact` resolution (`tests/config/resolve-config-pii.test.ts`)

**Slice 1 — defaults present when no `pii` block.** RED: `resolveConfig({ dsn }).redact` contains
`'authorization'` and `'password'`. GREEN: add `pii?` to `SdkOptions`, `redact` to `SdkConfig`,
`redactDefaults`-aware resolution + `redactionDefaults` constant. → passes.

**Slice 2 — custom fields appended to defaults.** RED: `resolveConfig({ dsn, pii: { fields:
['ssn'] } }).redact` contains both `'ssn'` and `'authorization'`. GREEN: none (Slice 1 impl appends).

**Slice 3 — `redactDefaults: false` drops defaults, keeps only `fields`.** RED:
`resolveConfig({ dsn, pii: { fields: ['ssn'], redactDefaults: false } }).redact` `toEqual(['ssn'])`
— no `'authorization'`. GREEN: none (the `=== false` branch handles it).

**Slice 4 — `redactDefaults: true` keeps defaults (explicit).** RED: `{ pii: { redactDefaults: true
} }` → `redact` contains `'authorization'`. GREEN: none.

**Slice 5 — `redact` is frozen.** RED: `Object.isFrozen(resolveConfig({ dsn }).redact)` is `true`.
GREEN: none (resolved value is `Object.freeze`d).

### Group B — type guards

**Slice 6 — `isLogRecord` (`tests/model/is-log-record.test.ts`).** RED: `true` for `{ kind: 'log',
... }`, `false` for `{ kind: 'error', ... }`. GREEN: create `src/model/is-log-record.ts`.

**Slice 7 — `isPlainObject` (`tests/foundation/is-plain-object.test.ts`).** RED: `true` for `{}`;
`false` for `null`, `[]`, `'x'`, `1`. GREEN: create `src/foundation/is-plain-object.ts`.

### Group C — `PiiRedactor` (`tests/processing/pii-redactor.test.ts`)

Helper: `logWith(attributes)` returns a `LogRecord`-shaped `TelemetryEvent`
(`{ kind:'log', timestamp:1, context:{service:'s',environment:'e'}, source:'test', message:'m',
attributes }`).

**Slice 8 — non-log event passes through (same reference).** RED:
```ts
const redactor = new PiiRedactor(['password']);
const errorEvent: TelemetryEvent = { kind: 'error', timestamp: 1, context: { service: 's', environment: 'e' } };
expect(redactor.process(errorEvent)).toBe(errorEvent);
```
GREEN: create `PiiRedactor` with the `!isLogRecord || attributes === undefined → return event` guard
+ `redactObject`/`redactValue` (final shape). → passes.

**Slice 9 — log without `attributes` passes through (same reference).** RED: a `LogRecord` with no
`attributes` → `process(event)` `toBe(event)`. GREEN: none.

**Slice 10 — top-level sensitive key masked, case-insensitive, non-sensitive survives.** RED:
```ts
const out = new PiiRedactor(['password']).process(
  logWith({ password: 'p', Authorization: 'Bearer x', userId: 42 }),
);
expect(isLogRecord(out) && out.attributes).toEqual({ password: '[REDACTED]', Authorization: '[REDACTED]', userId: 42 });
```
`Authorization` masked by the default-derived `authorization` (case-insensitive); `userId` survives.
GREEN: none — Slice 8 impl covers it.

**Slice 11 — nested objects and arrays of objects redacted recursively.** RED:
```ts
const out = new PiiRedactor(['token']).process(logWith({
  user: { name: 'a', token: 't' },
  events: [{ token: 't1', ok: 1 }, { token: 't2', ok: 2 }],
}));
expect(attrs(out)).toEqual({
  user: { name: 'a', token: '[REDACTED]' },
  events: [{ token: '[REDACTED]', ok: 1 }, { token: '[REDACTED]', ok: 2 }],
});
```
GREEN: none. (`redactValue` recurses plain objects and maps arrays.)

**Slice 12 — user-configured custom field masked; new frozen event, frozen attributes, input not
mutated.** RED:
```ts
const input = logWith({ ssn: '123', nested: { ssn: '456' }, list: [{ ssn: '789' }] });
const snapshot = JSON.parse(JSON.stringify(input));
const out = new PiiRedactor(['ssn']).process(input);

expect(out).not.toBe(input);
expect(Object.isFrozen(out)).toBe(true);
expect(Object.isFrozen(attrs(out))).toBe(true);
expect(Object.isFrozen(attrs(out).nested)).toBe(true);
expect(Object.isFrozen(attrs(out).list)).toBe(true);
expect(Object.isFrozen(attrs(out).list[0])).toBe(true);
expect(input).toEqual(snapshot);     // input untouched
expect(attrs(out)).toEqual({ ssn: '[REDACTED]', nested: { ssn: '[REDACTED]' }, list: [{ ssn: '[REDACTED]' }] });
```
GREEN: none — every produced object/array is `Object.freeze`d; input is spread/copied, never written.

**Slice 13 — matched key holding an object is fully masked (not recursed).** RED:
```ts
const out = new PiiRedactor(['authorization']).process(logWith({ Authorization: { scheme: 'Bearer', raw: 'x' } }));
expect(attrs(out)).toEqual({ Authorization: '[REDACTED]' });
```
Proves Decision 4 — a matched key redacts the whole value, no nested leak. GREEN: none.

### Group D — wiring + E2E

**Slice 14 — pipeline wiring (`src/sdk.ts`).** RED→GREEN: change
`new Pipeline([contextEnricher])` → `new Pipeline([contextEnricher, new PiiRedactor(config.redact)])`
(add the `PiiRedactor` import). `npm run typecheck` clean.

**Slice 15 — E2E through the real `Pipeline`: unredacted data never reaches `EventQueue`.**
Integration-style test (`tests/integration/pii-redaction.test.ts` or extend an existing capture
integration). Build the real SDK via `createSdk` with `pii: { fields: ['ssn'] }` and an
`InMemoryExporter` (existing support double), emit a log whose attributes carry `password`,
`Authorization`, and `ssn` (incl. nested), flush, then decode the captured envelope and assert those
values are `'[REDACTED]'` while non-sensitive survive. Proves the redactor sits **before** the queue
end-to-end. GREEN: none beyond Slice 14 (real pipeline already runs both processors).

### Slice 16 — Regression gate

`npm run typecheck && npm test && npm run build`. All Phase 1–7 tests pass unchanged: the redactor is
a **no-op on every event without sensitive attributes** (pass-through same ref, or new frozen object
with byte-identical attributes), and existing integration logs carry no `password`/`authorization`/
`token` keys. Zero edits to any pre-existing test file.

## Acceptance gate

```
npm run typecheck   # tsc --noEmit — guards narrow without `as`; redact is readonly string[]; narrower Processor return; zero any/as
npm test            # jest — Groups A–D + Phase 1-7 regression
npm run build       # tsup — ESM + CJS + .d.ts clean; no peer dep pulled in
```

Targeted runs while developing:
```
npx jest tests/config/resolve-config-pii.test.ts
npx jest tests/model/is-log-record.test.ts tests/foundation/is-plain-object.test.ts
npx jest tests/processing/pii-redactor.test.ts
npx jest tests/integration/pii-redaction.test.ts
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `PiiOptions` referenced by `SdkOptions`; `SdkConfig` carries frozen `redact`; `resolveConfig` honours `redactDefaults` true/false | Slices 1–5 + `resolve-config-pii.test.ts` |
| `LogRecord` attributes with `password`/`Authorization` (mixed case, nested, arrays of objects) → `[REDACTED]`; non-sensitive survive; custom field masked | Slices 10–13 |
| Returns a **new frozen** event, never mutates input; non-log + no-attributes pass through untouched | Slices 8, 9, 12 |
| Wired immediately after `ContextEnricher`; E2E unredacted data never reaches `EventQueue` | Slices 14, 15 |
| No `as`; narrowing via `isLogRecord`/`isPlainObject` | Slices 6, 7 + redactor final shape (Decision 6) |
| `npm run build` + `npm run typecheck` clean | Acceptance gate |
| All Phase 1–7 tests pass unchanged | Slice 16 |
| Strongly typed (no `any`/`as`), no comments, one thing per file | All files reviewed vs CLAUDE.md |

## Review Order

1. `src/constants/redaction-defaults.ts` — default sensitive field names
2. `src/config/pii-options.ts` — `PiiOptions`
3. `src/config/options.ts` — `pii?: PiiOptions`
4. `src/config/config.ts` — resolved `redact: readonly string[]`
5. `src/config/resolve-config.ts` — `redactDefaults`-aware frozen `redact` resolution
6. `src/foundation/is-plain-object.ts` — plain-object guard
7. `src/model/is-log-record.ts` — log-record guard
8. `src/processing/pii-redactor.ts` — `PiiRedactor`: field-name masking, recursive, frozen
9. `src/sdk.ts` — `Pipeline([contextEnricher, new PiiRedactor(config.redact)])`
10. `tests/config/resolve-config-pii.test.ts`
11. `tests/foundation/is-plain-object.test.ts`
12. `tests/model/is-log-record.test.ts`
13. `tests/processing/pii-redactor.test.ts`
14. `tests/integration/pii-redaction.test.ts`
