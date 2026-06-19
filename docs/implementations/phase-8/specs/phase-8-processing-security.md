# Spec: Phase 8 — Processing & Security Hardening

> Status: **DRAFT — awaiting approval.** Companion to
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §3 (fail-closed/fail-open),
> §10 (processing layer), §15 (configuration), §16 (security & privacy), and
> [`../../../ROADMAP.md`](../../../ROADMAP.md) Phase 8 + the **Security gate**. Builds on the
> Phase 1–7 stack: the `Pipeline`/`Processor` chain, `ContextEnricher`, `Dispatcher`,
> `resolveConfig()`, `Dsn`, `Diagnostics`, the shared `Clock`/`Randomness` seams, and the four
> live signals.

## Objective

Make the data **safe** and the config **complete**. This is the **security gate**: redaction
and TLS enforcement are prerequisites before any real/production traffic flows
(ROADMAP). After this phase:

- Nothing unredacted is ever buffered, compressed, or sent — `PiiRedactor` masks configured
  fields + default sensitive patterns **before the queue** (early in the `Pipeline`, after
  `ContextEnricher`).
- Bad config fails **loud and early** at `init()` (`resolveConfig` validates and throws
  `ConfigError`); runtime stays fail-open.
- Volume is cut early via an optional `RateSampler` (probabilistic drop). `LevelFilter` (the
  other §10 volume processor) is **deferred** — see the scope decisions below.

**User:** SDK author (us), closing the security gate before production. **Success:** the
criteria below all pass — headline being “a log carrying `password`/`Authorization` arrives
redacted, and invalid config throws at `init()`, not at runtime” (ROADMAP “Done when”).

### Already shipped — verified, not rebuilt (read this first)

Two ROADMAP Phase 8 line-items already exist from earlier phases. Phase 8 **locks them with
tests**, it does not re-implement them:

- **TLS enforcement** — `Dsn` (`src/config/dsn.ts`) already rejects non-`https:` endpoints
  unless the host is loopback (`localhost`/`127.0.0.1`/`::1`), throwing `ConfigError`. Phase 8
  adds explicit regression tests if coverage is thin; no code change expected.
- **Diagnostics secret-scrubbing** — `Diagnostics` (`src/foundation/diagnostics.ts`) already
  scrubs the DSN `publicKey` + `endpoint` from every line and is `debug`-gated to the original
  stderr. Phase 8 verifies the DSN is never logged; no code change expected.

The genuinely new work is **`PiiRedactor`**, **`resolveConfig` validation**, and the two
volume processors (with their prerequisites called out below).

### In scope

**1. `PiiRedactor` (`src/processing/pii-redactor.ts`) — the security gate.** A `Processor`
that masks sensitive values **by field name**, recursively, on `LogRecord.attributes`. Default
patterns (auth headers, `password`/`token`-like keys) are on unless disabled, merged with
user-configured fields. Positioned in the `Pipeline` immediately after `ContextEnricher` so no
unredacted data reaches the `EventQueue`. Frozen output; never mutates input (§3 immutability).

**2. Redaction config — `PiiOptions` (`src/config/pii-options.ts`).** Matches ARCHITECTURE
§15: `pii?: { fields?: string[]; redactDefaults?: boolean }`. `resolveConfig` resolves it into
the frozen `SdkConfig` as a concrete field list (`redactDefaults: true` → defaults ⊕ `fields`;
`false` → `fields` only). `createSdk` constructs `PiiRedactor` from it.

**3. `resolveConfig()` validation (`src/config/validate-options.ts` + wiring).** Fail-closed at
`init()`: a single `validateOptions(options)` called at the top of `resolveConfig`, throwing
`ConfigError` (the one place the SDK throws at the host — §3 principle 7, §15). Validates:
- `sampling.traces` ∈ [0, 1]; `sampling.rate` ∈ [0, 1] (see RateSampler).
- All provided transport numerics are finite and positive: `maxBatchSize`, `flushIntervalMs`,
  `maxQueueSize`, `shutdownTimeoutMs`, `retry.{baseDelayMs,maxDelayMs,maxAttempts}`,
  `breaker.{failureThreshold,cooldownMs}`, `metrics.intervalMs`.
- (`Dsn` continues to own DSN/TLS validation — `validateOptions` does not duplicate it.)

**4. `RateSampler` (`src/processing/rate-sampler.ts`) — optional probabilistic drop.** A
`Processor` that keeps an event with probability `sampling.rate` using the **injected
`Randomness`** seam (§3 principle 6 — no hidden randomness), dropping otherwise. Default
`rate = 1` (keep everything) so it is a no-op unless configured. Last in the chain
(enrich → redact → filter → sample), so we never sample away data we’d have dropped anyway.

### Out of scope (deferred — decided)

- **`LevelFilter` + the log-level model work (Q1 → defer).** `LogRecord` carries no `level`
  field and the sources discard it (`level: _level` in `pino-source.ts`/`winston-source.ts`),
  so `LevelFilter` is inert without a model + source change (new `LogLevel`/`logLevelRank`
  types, `level` on `LogRecord`, mapping in all four sources, `logs.minLevel` config). Split
  into its own slice when log-volume control is actually needed; the security gate stays tight.
- **Env-var config layer (Q3 → defer).** §15’s `defaults ⊕ env ⊕ options` env tier is not
  built here. Apps pass env through options today (`init({ dsn: process.env.PENTASTACK_DSN })`).
  `validateOptions` is written to slot in front of an env layer later with no change.
- **Redacting `ErrorEvent.message` / stack frames (Q2 → accept limitation).** Errors have no
  `attributes`; field-based redaction does not reach them. Documented as a known residual leak
  path; add value-scanning only if a concrete requirement appears (heavier, false-positive-prone).
- **Field-level encryption / custom redaction callback hooks** → on demand (ROADMAP
  “Skipped → add when”).
- **Value-pattern redaction** (regex over message *bodies*, e.g. credit-card/JWT shapes) —
  Phase 8 redacts by **field name** only, matching §10/§16 (“configured fields/patterns” =
  key patterns). Add body-scanning when a concrete requirement exists.
- **`logs.captureConsole` and other §15 log toggles** unrelated to filtering — separate
  concern, not part of the security gate.
- **Per-signal sampling matrix** — one `sampling.rate` for the log/error pipeline plus the
  existing `sampling.traces` (OTel head-sampling, already consumed by `TracingBridge`). A
  full per-kind matrix is deferred.

## Tech Stack

- **Language:** TypeScript, `strict`. Zero-tolerance `CLAUDE.md` rules apply (no `any`, no
  `as`, no comments, one thing per file, role-based names, reuse over redeclaration).
- **Runtime:** Node 18+.
- **Dependencies:** **none new.** All work is pure core — no OTel, no third-party packages.
- **Build/Test:** tsup / Jest, unchanged. No new entry points (all under the root `.` export).

## Commands

```
Build:        npm run build
Type-check:   npm run typecheck
Test:         npm test
Single test:  npx jest <path> -t "<test name>"
Dev app:      npm run dev
Collector:    npm run collector
```

## Project Structure

New and modified files only. **NEW** = new file; **(extended)** = existing file gains code.

```
src/
  constants/
    redaction-defaults.ts     # default sensitive field names                       (NEW)
  model/
    is-log-record.ts          # event is LogRecord guard (no cast)                  (NEW)
  foundation/
    is-plain-object.ts        # unknown → Record guard for recursion                (NEW)
  processing/
    pii-redactor.ts           # PiiRedactor: mask attributes by field name          (NEW)
    rate-sampler.ts           # RateSampler: probabilistic drop via Randomness      (NEW)
  config/
    pii-options.ts            # PiiOptions interface                                 (NEW)
    validate-options.ts       # validateOptions(): fail-closed at init()            (NEW)
    options.ts                # + pii?, sampling.rate                           (extended)
    config.ts                 # + redact: string[], sampleRate                 (extended)
    sampling-options.ts       # + rate?: number                                (extended)
    resolve-config.ts         # call validateOptions; resolve pii/sampling      (extended)
  sdk.ts                      # Pipeline += PiiRedactor, RateSampler            (extended)

tests/
  processing/
    pii-redactor.test.ts      # redaction unit tests                                (NEW)
    rate-sampler.test.ts      # sampling with FixedRandomness                       (NEW)
  config/
    validate-options.test.ts  # invalid config throws ConfigError                   (NEW)
    resolve-config-pii.test.ts# pii/redactDefaults resolution                       (NEW)
    dsn.test.ts               # + non-TLS rejection regression             (extended)
  foundation/
    diagnostics.test.ts       # + DSN never logged assertion               (extended)
```

## Code Style

Snippets for the patterns new in Phase 8. (`Processor` and `Pipeline` are unchanged.)

**`isLogRecord` — narrow without a cast** (CLAUDE.md forbids `as`; `TelemetryEvent` is not a
discriminated union, so a user-defined guard is the clean route):

```ts
import { LogRecord } from './log-record';
import { TelemetryEvent } from './telemetry-event';

export function isLogRecord(event: TelemetryEvent): event is LogRecord {
  return event.kind === 'log';
}
```

**`PiiRedactor` — mask attributes by field name, recursively, frozen output:**

```ts
import { isPlainObject } from '../foundation/is-plain-object';
import { isLogRecord } from '../model/is-log-record';
import { TelemetryEvent } from '../model/telemetry-event';
import { Processor } from './processor';

const mask = '[REDACTED]';

export class PiiRedactor implements Processor {
  private readonly fields: ReadonlySet<string>;

  constructor(fields: readonly string[]) {
    this.fields = new Set(fields.map((field) => field.toLowerCase()));
  }

  process(event: TelemetryEvent): TelemetryEvent {
    if (!isLogRecord(event) || event.attributes === undefined) {
      return event;
    }
    return Object.freeze({ ...event, attributes: this.redactRecord(event.attributes) });
  }

  private redactRecord(input: Record<string, unknown>): Record<string, unknown> {
    const output: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      output[key] = this.fields.has(key.toLowerCase()) ? mask : this.redactValue(value);
    }
    return Object.freeze(output);
  }

  private redactValue(value: unknown): unknown {
    if (Array.isArray(value)) {
      return Object.freeze(value.map((item) => this.redactValue(item)));
    }
    if (isPlainObject(value)) {
      return this.redactRecord(value);
    }
    return value;
  }
}
```

**`validateOptions` — fail-closed at `init()`:**

```ts
import { ConfigError } from './config-error';
import { SdkOptions } from './options';

function requirePositive(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
    throw new ConfigError(`${name} must be a positive number`);
  }
}

function requireRatio(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) {
    throw new ConfigError(`${name} must be between 0 and 1`);
  }
}

export function validateOptions(options: SdkOptions): void {
  requireRatio('sampling.traces', options.sampling?.traces);
  requireRatio('sampling.rate', options.sampling?.rate);
  const transport = options.transport;
  requirePositive('transport.maxBatchSize', transport?.maxBatchSize);
  requirePositive('transport.flushIntervalMs', transport?.flushIntervalMs);
  requirePositive('transport.maxQueueSize', transport?.maxQueueSize);
  requirePositive('transport.shutdownTimeoutMs', transport?.shutdownTimeoutMs);
  requirePositive('transport.retry.baseDelayMs', transport?.retry?.baseDelayMs);
  requirePositive('transport.retry.maxDelayMs', transport?.retry?.maxDelayMs);
  requirePositive('transport.retry.maxAttempts', transport?.retry?.maxAttempts);
  requirePositive('transport.breaker.failureThreshold', transport?.breaker?.failureThreshold);
  requirePositive('transport.breaker.cooldownMs', transport?.breaker?.cooldownMs);
  requirePositive('metrics.intervalMs', options.metrics?.intervalMs);
}
```

**`RateSampler` — probabilistic drop via the injected `Randomness` seam** (no hidden
randomness — §3 principle 6):

```ts
import { Randomness } from '../foundation/randomness';
import { TelemetryEvent } from '../model/telemetry-event';
import { Processor } from './processor';

export class RateSampler implements Processor {
  constructor(
    private readonly randomness: Randomness,
    private readonly rate: number
  ) {}

  process(event: TelemetryEvent): TelemetryEvent | null {
    if (this.rate >= 1) {
      return event;
    }
    return this.randomness.next() < this.rate ? event : null;
  }
}
```

**Pipeline wiring in `createSdk` — one-line registrations, order fixed (§10):**

```ts
const pipeline = new Pipeline([
  contextEnricher,
  new PiiRedactor(config.redact),
  new RateSampler(randomness, config.sampleRate),
]);
```

(`LevelFilter` slots in between `PiiRedactor` and `RateSampler` when the deferred level work
lands — a one-line registration, the order in §10 is preserved.)

## Testing Strategy

- **`PiiRedactor` (headline)** — feed a `LogRecord` with `attributes` containing `password`,
  `Authorization` (mixed-case → case-insensitive match), a nested object, and an array of
  objects; assert every sensitive value becomes `[REDACTED]`, non-sensitive values survive,
  the result is frozen and not the same reference, and a user-configured custom field is also
  masked. Non-log events and logs without `attributes` pass through untouched.
- **`validateOptions` / `resolveConfig`** — table of invalid inputs (`sampling.traces = 1.5`,
  `transport.maxBatchSize = 0`, negative `flushIntervalMs`, `metrics.intervalMs = -1`) each
  throws `ConfigError` at `resolveConfig` time; valid/omitted inputs resolve cleanly; `pii`
  resolution honours `redactDefaults` true/false; defaults frozen.
- **`RateSampler`** — drive with `FixedRandomness` (existing test seam) to make keep/drop
  deterministic: `rate = 0` drops all, `rate = 1` keeps all (no RNG call), `rate = 0.5` keeps
  exactly the values below the threshold. No real randomness.
- **TLS / Diagnostics regression** — `Dsn` rejects `http://ingest.example.com` with
  `ConfigError` but accepts `http://localhost`; `Diagnostics` output never contains the DSN
  public key or endpoint.
- **Determinism:** injected `Clock` + `FixedRandomness`, no real timers, no network.
- **No regressions:** all Phase 1–7 tests pass unchanged. **Coverage:** 85% program-wide.

## Boundaries

**Always:**

- `PiiRedactor` runs **before** `EventQueue` — unredacted data never reaches the buffer or the
  wire (§16). Redaction is by field name, case-insensitive, recursive, frozen output.
- Invalid config throws `ConfigError` **only** inside `resolveConfig` (`init()` time); runtime
  processors never throw (`Pipeline` survivors flow, drops return `null`).
- `RateSampler` uses the injected `Randomness`; `Processor`s read no global time/RNG.
- Strongly typed (no `any`, no `as` — use `isLogRecord`/`isPlainObject` guards), no comments,
  one thing per file, role-based names, reuse over redeclaration.
- `npm run typecheck` and `npm test` clean before commit.

**Ask first (the remaining Open Questions below):**

- `sampling.rate` semantics — one pipeline-wide ratio vs. per-kind (Q4).
- An explicit `allowInsecure` local-dev TLS opt-in beyond loopback (Q5).

**Never:**

- Defer redaction to the server, or queue/compress before redacting.
- Mutate an event in place — `Processor`s return new frozen events or `null`.
- Log the DSN or any secret in `Diagnostics`.
- Throw from a `Processor` at runtime (fail-open); only `resolveConfig` throws (fail-closed).
- Add value-body pattern scanning or encryption here (out of scope).

## Success Criteria

1. `npm run build` and `npm run typecheck` are clean; all Phase 1–7 tests pass unchanged.
2. **PII (headline):** a `LogRecord` whose `attributes` carry `password` / `Authorization`
   (any case, including nested) arrives with those values `[REDACTED]` — asserted by
   `pii-redactor.test.ts` and an end-to-end check through the real `Pipeline`. Unredacted data
   never reaches the `EventQueue`.
3. **Config (headline):** invalid config (`sampling` out of range, non-positive transport
   numerics) throws `ConfigError` at `init()` / `resolveConfig`, never at runtime — asserted by
   `validate-options.test.ts`.
4. **PiiRedactor wiring:** registered in the `Pipeline` immediately after `ContextEnricher`,
   constructed from resolved `pii` config; `redactDefaults` toggle honoured.
5. **TLS:** non-`https:` non-loopback DSNs rejected at config time (regression-tested).
6. **Diagnostics:** the DSN is never present in diagnostics output (regression-tested).
7. **RateSampler:** present last in the chain (§10 order); deterministic under
   `FixedRandomness`; no-op at `rate = 1`.

## Resolved decisions

- **Q1 — LevelFilter:** **deferred.** The log-level model work is split into its own slice;
  Phase 8 ships the security gate (`PiiRedactor` + validation) plus `RateSampler`.
- **Q2 — error-message redaction:** **accepted as a known limitation.** Documented in
  Out of scope; revisit only on a concrete requirement.
- **Q3 — env-var config layer:** **deferred.** Apps pass env through options;
  `validateOptions` slots in front of an env tier later with no change.

## Open Questions

1. **Q4 — `sampling.rate` semantics.** One pipeline-wide drop ratio for logs+errors
   (proposed), or per-kind ratios? Does the gateway expect any sampling metadata on
   sampled-in events?
2. **Q5 — local-dev TLS opt-in.** `Dsn` allows plain `http` only for loopback hosts today. Is
   an explicit `allowInsecure` opt-in (per §16 “unless explicitly opted into for local dev”)
   wanted, or is loopback-only sufficient?
```
