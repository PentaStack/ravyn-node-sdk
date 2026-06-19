# Plan: Issue 2 — `resolveConfig` validation + TLS/Diagnostics regression locks

> Slice of [`../specs/phase-8-processing-security.md`](../specs/phase-8-processing-security.md).
> Issue: [`../issues/02-resolve-config-validation-tls-diagnostics.md`](../issues/02-resolve-config-validation-tls-diagnostics.md).
> Contract: [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §3 (principle 7, fail-closed config),
> §15 (config). Format mirrors
> [`./issue-01-pii-redactor-config-wiring-plan.md`](./issue-01-pii-redactor-config-wiring-plan.md).
> **Security gate** — config fails closed at `init()`; TLS + DSN-scrubbing locked so later refactors
> can't silently regress them.

## Context

`resolveConfig` (`src/config/resolve-config.ts`) today resolves defaults and freezes, but **validates
nothing** numeric — a `sampling.traces = 1.5` or `maxBatchSize = 0` flows straight through to runtime.
This issue adds one `validateOptions(options)` call as the first statement, the **single place the SDK
is allowed to throw at the host** (§3 principle 7: loud at setup, quiet at runtime).

The two security-gate items are **already shipped** and only need regression locks here — verbatim from disk:

```ts
// src/config/dsn.ts  — already enforces https-or-loopback:
if (url.protocol !== 'https:' && !Dsn.isLoopback(url)) throw new ConfigError('DSN must use https');
// isLoopback: http: AND hostname ∈ {localhost, 127.0.0.1, ::1}

// src/foundation/diagnostics.ts  — already scrubs secrets from every emitted line:
private redact(line) { return this.secrets.reduce((t, s) => s.length > 0 ? t.split(s).join('[REDACTED]') : t, line); }
```

Existing coverage that already partly locks them:
- `tests/config/dsn.test.ts` — https parse, `localhost` + `127.0.0.1` loopback accept, non-loopback
  http reject, missing-key reject. **Gap: no `::1` case.**
- `tests/foundation/diagnostics.test.ts` — `record()` never leaks public key or endpoint.
  **Gap: `warn()` path unverified.**

**Toolchain facts** (same as issue 1): `strict`, `exactOptionalPropertyTypes` off. Jest
`roots: ['<rootDir>/tests']` + `testMatch: ['**/*.test.ts']` auto-discovers the new
`tests/config/validate-options.test.ts`. No config change.

The shapes `validateOptions` reads (all sub-options are flat, all numeric fields optional):

```ts
// sampling-options.ts  SamplingOptions { traces? }           ← gains  rate?
// transport-options.ts TransportOptions { maxBatchSize?, flushIntervalMs?, maxQueueSize?, shutdownTimeoutMs?, retry?, breaker? }
// retry-options.ts     RetryOptions     { baseDelayMs?, maxDelayMs?, maxAttempts? }
// breaker-options.ts   BreakerOptions   { failureThreshold?, cooldownMs? }
// metrics-options.ts   MetricsOptions   { intervalMs? }
```

## What this ships (and deliberately does not)

Ships: 1 new validator file, 1 one-line options edit, 1 one-line resolve edit, 1 new test file, 2
test extensions. **Zero production change to `Dsn`/`Diagnostics`** — they already pass; the tests
prove it stays that way.

| New | Role |
|---|---|
| `src/config/options-validator.ts` | `OptionsValidator` — chainable per-group `validateSampling`/`validateTransport`/`validateMetrics` (transport delegates to private `validateRetry`/`validateBreaker`) accumulate into `errors` via private `requireRatio`/`requirePositive`/`requireNonNegative`; `throwIfInvalid()` throws one `ConfigError` listing all failures |
| `src/config/validate-options.ts` | `validateOptions(options): void` — builds an `OptionsValidator`, chains every field check, calls `throwIfInvalid()` |
| `tests/config/validate-options.test.ts` | every invalid field throws `ConfigError`; valid + omitted pass; `resolveConfig` throws at resolve time (wiring proof) |

| Modified | Change |
|---|---|
| `src/config/sampling-options.ts` | add `rate?: number` (validated now, wired by issue 3) |
| `src/config/resolve-config.ts` | `validateOptions(options);` as **first statement** |
| `src/config/dsn.ts` | **bug fix** — loopback check `'::1'` → `'[::1]'` (see Decision 6) |
| `tests/config/dsn.test.ts` | add `::1` loopback-accept case |
| `tests/foundation/diagnostics.test.ts` | add `warn()`-path no-leak case |

**Out of scope:** DSN/TLS validation logic (owned by `Dsn`, untouched), the `RateSampler` that
consumes `sampling.rate` (issue 3), any non-numeric option validation (string fields are typed, not
range-checked).

## Key design decisions

### 1. `OptionsValidator` class accumulates failures; `validateOptions` drives the chain

The checks live as chainable methods on `OptionsValidator` (`src/config/options-validator.ts`): each
`requireRatio`/`requirePositive`/`requireNonNegative` pushes onto a private `errors: string[]` and
returns `this`; `throwIfInvalid()` throws one `ConfigError` joining every failure. `validateOptions`
(`src/config/validate-options.ts`) is the thin driver that news the validator, chains every field,
and calls `throwIfInvalid()`. This is **collect-all** (report every bad field at once), not
first-throw — a deliberate change from the original free-function sketch, chosen by the author.
`resolveConfig` still calls `validateOptions(options)`, so the wiring contract is unchanged.

### 2. Guards are `value !== undefined && <bad>` — omitted is always valid

Every numeric option is optional. A check only fires when a value is **present**, so omitting a field
never throws (acceptance: "valid and omitted inputs resolve cleanly"). `Number.isFinite` rejects
`NaN`/`Infinity` before the range test, so `requirePositive` rejects `Infinity` and `requireRatio`
rejects `NaN`.

```ts
function requireRatio(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1))
    throw new ConfigError(`${name} must be between 0 and 1`);
}
function requirePositive(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isFinite(value) || value <= 0))
    throw new ConfigError(`${name} must be a positive number`);
}
```

### 3. `sampling.rate` added to the type now, consumed later

`validateOptions` must range-check `options.sampling?.rate`; under `no any`/`no as` the field has to
exist on `SamplingOptions`. One line (`rate?: number`) added now; issue 3 wires the `RateSampler` that
reads it. Validating an as-yet-unconsumed field is harmless and is what the acceptance criteria
demands (`sampling.rate = -0.1` must throw).

### 4. Validation is the first statement of `resolveConfig` — throws before any work

`validateOptions(options);` runs before `new Dsn(...)` and any default resolution, so invalid config
fails at `init()` time (§3 principle 7) and the rest of `resolveConfig` only ever sees sane input.
`Dsn` still owns DSN/TLS validation — `validateOptions` does not duplicate it.

### 5. Regression locks assert *existing* behavior

The two test extensions close coverage gaps (`::1`, `warn()`) so a future refactor that weakens TLS
or secret-scrubbing fails CI. `Diagnostics.warn()` passed unchanged. `Dsn` did **not** (Decision 6).

### 6. `maxAttempts` is non-negative, not strictly positive; `Dsn` `::1` was a latent bug

Two deviations the TDD loop surfaced, both kept because "all Phase 1–7 tests pass unchanged" and the
runtime semantics outrank the issue's prose:

- **`retry.maxAttempts`** — `RetryPolicy.shouldRetry` is `attempt < maxAttempts`, so `0` means "no
  retries", a value Phase-2's `flush.test.ts` relies on. Validated with a third helper
  `requireNonNegative` (rejects `< 0` / non-finite), not `requirePositive`. The issue listed it under
  positives; `0` is a legitimate count. `maxBatchSize`/intervals stay strictly positive (a `0` batch
  or interval is nonsense).
- **`Dsn` loopback `::1`** — the existing check compared `url.hostname === '::1'`, but `URL.hostname`
  returns `[::1]` (brackets), so the branch was dead and `::1` DSNs were rejected. The new `::1`
  regression test failed RED against shipped code, exposing the bug; fixed to `'[::1]'`. This is the
  one production edit beyond the validator — the regression lock did its job.

## Exact typed interfaces / signatures (final shapes)

```ts
// src/config/sampling-options.ts  (add)
export interface SamplingOptions { traces?: number; rate?: number; }

// src/config/validate-options.ts
import { ConfigError } from './config-error';
import { SdkOptions } from './options';

function requireRatio(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) {
    throw new ConfigError(`${name} must be between 0 and 1`);
  }
}

function requirePositive(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
    throw new ConfigError(`${name} must be a positive number`);
  }
}

export function validateOptions(options: SdkOptions): void {
  requireRatio('sampling.traces', options.sampling?.traces);
  requireRatio('sampling.rate', options.sampling?.rate);
  requirePositive('transport.maxBatchSize', options.transport?.maxBatchSize);
  requirePositive('transport.flushIntervalMs', options.transport?.flushIntervalMs);
  requirePositive('transport.maxQueueSize', options.transport?.maxQueueSize);
  requirePositive('transport.shutdownTimeoutMs', options.transport?.shutdownTimeoutMs);
  requirePositive('transport.retry.baseDelayMs', options.transport?.retry?.baseDelayMs);
  requirePositive('transport.retry.maxDelayMs', options.transport?.retry?.maxDelayMs);
  requirePositive('transport.retry.maxAttempts', options.transport?.retry?.maxAttempts);
  requirePositive('transport.breaker.failureThreshold', options.transport?.breaker?.failureThreshold);
  requirePositive('transport.breaker.cooldownMs', options.transport?.breaker?.cooldownMs);
  requirePositive('metrics.intervalMs', options.metrics?.intervalMs);
}

// src/config/resolve-config.ts  (first statement)
export function resolveConfig(options: SdkOptions): SdkConfig {
  validateOptions(options);
  // ...existing resolution unchanged
}
```

## TDD sequence (red → green → refactor; typecheck clean at every slice boundary)

> Determinism: `validateOptions` is pure (input → throw-or-return). No clock, randomness, network. All
> config tests call `validateOptions`/`resolveConfig` directly. Build the validator + its tests first,
> wire it, then the two regression-lock extensions.

### Group A — `validateOptions` (`tests/config/validate-options.test.ts`)

Helper: `valid = { dsn: 'https://key@ingest.pentastack.io/1' }` — a minimal options object each case
spreads onto.

**Slice 1 — ratio out of range throws.** RED:
```ts
expect(() => validateOptions({ ...valid, sampling: { traces: 1.5 } })).toThrow(ConfigError);
expect(() => validateOptions({ ...valid, sampling: { rate: -0.1 } })).toThrow(ConfigError);
```
GREEN: create `src/config/validate-options.ts` with `requireRatio` + the two `sampling` checks; add
`rate?: number` to `SamplingOptions`. → passes.

**Slice 2 — non-positive positives throw.** RED, one `expect(...).toThrow(ConfigError)` per field:
`transport.maxBatchSize = 0`, `flushIntervalMs: -1`, `maxQueueSize: 0`, `shutdownTimeoutMs: -5`,
`retry: { baseDelayMs: 0 }`, `retry: { maxDelayMs: -1 }`, `retry: { maxAttempts: 0 }`,
`breaker: { failureThreshold: 0 }`, `breaker: { cooldownMs: -1 }`, `metrics: { intervalMs: -1 }`.
GREEN: add `requirePositive` + the remaining checks. → passes.

**Slice 3 — non-finite rejected.** RED: `sampling: { traces: NaN }` and
`transport: { maxBatchSize: Infinity }` each `toThrow(ConfigError)`. GREEN: none (`Number.isFinite`
guard already in both helpers).

**Slice 4 — valid + omitted pass.** RED: `expect(() => validateOptions(valid)).not.toThrow()` and a
fully-populated valid object (`sampling: { traces: 0, rate: 1 }`, `transport` with positive fields,
`metrics: { intervalMs: 1 }`) `not.toThrow()`. Asserts boundaries `0`/`1` are valid ratios and `0` is
**not** a valid positive. GREEN: none.

### Group B — wiring (`src/config/resolve-config.ts` + same test file)

**Slice 5 — `resolveConfig` throws at resolve time.** RED:
`expect(() => resolveConfig({ ...valid, transport: { maxBatchSize: 0 } })).toThrow(ConfigError)`.
GREEN: add `validateOptions(options);` as the first statement of `resolveConfig`. → passes.

**Slice 6 — valid `resolveConfig` still resolves frozen.** RED:
`expect(Object.isFrozen(resolveConfig(valid))).toBe(true)` and `resolveConfig(valid).enabled === true`.
GREEN: none — proves the new call is a no-op on valid input; existing `resolve-config*.test.ts` are
the broader guarantee.

### Group C — regression locks (extend existing files)

**Slice 7 — `Dsn` accepts `::1` loopback (`tests/config/dsn.test.ts`).** RED: add
```ts
it('allows http for the ::1 loopback host', () => {
  expect(new Dsn('http://key@[::1]:9000/1').endpoint).toBe('http://[::1]:9000');
});
```
GREEN: none — `isLoopback` already matches `::1`. (Existing http-non-loopback-reject case already
covers the `http://ingest.example.com` acceptance criterion.)

**Slice 8 — `Diagnostics.warn()` never leaks (`tests/foundation/diagnostics.test.ts`).** RED: add a
case building `Diagnostics(true, write, [publicKey, endpoint])`, calling
`diagnostics.warn(\`retry to ${endpoint}/1 with ${publicKey}\`)`, asserting the written line excludes
both and contains `[REDACTED]`. GREEN: none — `warn` routes through the same `redact`.

### Slice 9 — Regression gate

`npm run typecheck && npm test && npm run build`. All Phase 1–7 tests pass unchanged: `validateOptions`
is a no-op on every valid config the existing suites use; the only production edits are one new call
and one new optional field. Zero edits to any pre-existing test assertion (only additive `it` blocks).

## Acceptance gate

```
npm run typecheck   # tsc --noEmit — no any/as; rate? typed; helpers take number|undefined
npm test            # jest — Groups A–C + Phase 1-7 regression
npm run build       # tsup — ESM + CJS + .d.ts clean
```

Targeted runs while developing:
```
npx jest tests/config/validate-options.test.ts
npx jest tests/config/dsn.test.ts
npx jest tests/foundation/diagnostics.test.ts
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `sampling.traces=1.5`, `sampling.rate=-0.1`, `maxBatchSize=0`, negative `flushIntervalMs`, `metrics.intervalMs=-1` each throw `ConfigError` at `resolveConfig` time | Slices 1, 2, 5 |
| Valid + omitted resolve cleanly; resolved config stays frozen; existing `resolve-config*.test.ts` pass | Slices 4, 6, 9 |
| `Dsn` rejects `http://ingest.example.com`, accepts `http://localhost` (+ `::1`) | existing `dsn.test.ts` + Slice 7 |
| `Diagnostics` never emits DSN public key or endpoint | existing `diagnostics.test.ts` + Slice 8 |
| `npm run build` + `npm run typecheck` clean | Acceptance gate |
| All Phase 1–7 tests pass unchanged | Slice 9 |
| Strongly typed (no any/as), no comments, one thing per file | All files reviewed vs CLAUDE.md |

## Review Order

1. `src/config/sampling-options.ts` — `rate?: number`
2. `src/config/options-validator.ts` — `OptionsValidator` chainable accumulator + `throwIfInvalid`
3. `src/config/validate-options.ts` — `validateOptions` drives the chain
4. `src/config/resolve-config.ts` — `validateOptions` as first statement
5. `src/config/dsn.ts` — `::1` loopback bug fix (`'::1'` → `'[::1]'`)
6. `tests/config/validate-options.test.ts` — invalid throws, accumulation, valid/omitted pass, resolve-time wiring
7. `tests/config/dsn.test.ts` — `::1` loopback lock
8. `tests/foundation/diagnostics.test.ts` — `warn()` no-leak lock
