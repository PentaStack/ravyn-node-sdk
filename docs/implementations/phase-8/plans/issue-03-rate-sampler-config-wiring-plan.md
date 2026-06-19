# Plan: Issue 3 — `RateSampler` + `sampling.rate` config + pipeline wiring

> Slice of [`../specs/phase-8-processing-security.md`](../specs/phase-8-processing-security.md).
> Issue: [`../issues/03-rate-sampler-config-wiring.md`](../issues/03-rate-sampler-config-wiring.md).
> Contract: [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §10 (processing layer, chain order),
> §3 principle 6 (no hidden randomness), §15 (config), §18 (testing). Format mirrors
> [`./issue-01-pii-redactor-config-wiring-plan.md`](./issue-01-pii-redactor-config-wiring-plan.md).

## Context

Pipeline today is `[contextEnricher, piiRedactor]` (`src/sdk.ts:204`). This issue adds the **last**
stage — `RateSampler` — and the resolved `sampleRate` it consumes. Per §10 the fixed chain is
`enrich → redact → (filter) → sample`; `LevelFilter` is deferred (level field still discarded at the
sources), so sampler slots directly after redactor for now.

**Already on disk from Issue 1/2 (verified) — shrinks this issue:**

```ts
// src/config/sampling-options.ts          rate? ALREADY present
export interface SamplingOptions { traces?: number; rate?: number; }

// src/config/options-validator.ts:11      sampling.rate ratio ALREADY validated (Issue 2)
validateSampling(s) { return this.requireRatio('sampling.traces', s?.traces)
                                 .requireRatio('sampling.rate', s?.rate); }   // -> "must be between 0 and 1"
```

So **no `SamplingOptions` edit and no validator edit** — the issue's "add `rate?`" and "range check"
are done. Remaining work is the resolved field, the processor, the wiring, the tests.

```ts
// src/foundation/randomness.ts            injected seam (principle 6)
export interface Randomness { next(): number; bytes(count: number): Buffer; }

// src/processing/processor.ts
export interface Processor { process(event: TelemetryEvent): TelemetryEvent | null; }

// src/sdk.ts:157   randomness already constructed at the composition root, in scope at :204
const randomness = dependencies.randomness ?? new SystemRandomness();
```

`tests/support/fixed-randomness.ts` exists: `new FixedRandomness(v).next()` always returns `v`.

**Toolchain facts** (same as Issue 1): `strict`, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes` **off** → conditional spread yields key-present-or-absent. Jest
`roots: ['<rootDir>/tests']`, `testMatch: ['**/*.test.ts']` auto-discovers new files in
`tests/config/` and `tests/processing/`. No jest config change.

## What this ships (and deliberately does not)

Ships: 1 config-shape edit, 1 resolve edit, 1 processor, 1 one-line wiring edit, 2 test files.

| New | Role |
|---|---|
| `src/processing/rate-sampler.ts` | `RateSampler implements Processor` — keep with prob `rate` via injected `Randomness`, `rate >= 1` short-circuits (no RNG call) |
| `tests/processing/rate-sampler.test.ts` | keep-all at `rate=1` (no RNG call), drop-all at `rate=0`, threshold at `rate=0.5` under `FixedRandomness`, pass-through is same ref |
| `tests/config/resolve-config-sampling.test.ts` | `sampleRate` defaults to `1`, passes through `sampling.rate`, frozen config |

| Modified | Change |
|---|---|
| `src/config/config.ts` | add resolved `sampleRate: number` (**non-optional**) |
| `src/config/resolve-config.ts` | `sampleRate: options.sampling?.rate ?? 1` |
| `src/sdk.ts` | append `new RateSampler(randomness, config.sampleRate)` to the `Pipeline` array (one line + import) |

**Out of scope:** `LevelFilter` (level field is discarded at the log sources — `src/capture/sources/*`
drop `level`; reviving it is its own deferred issue), per-kind sampling ratios, sampling metadata on
kept events (spec Q4: one pipeline-wide ratio, no metadata).

## Key design decisions

### 1. `sampleRate` is non-optional resolved config — always a concrete number

`SdkConfig.sampleRate: number`, not `sampleRate?`. `resolveConfig` always produces `1` or the
configured value, so `RateSampler` receives a real number — no nullable to guard ("no unnecessary
nullables"). The raw `sampling?` block stays on `SdkConfig` as-is; `sampleRate` is the resolved
projection the processor consumes.

### 2. `rate >= 1` short-circuits before touching `Randomness`

```ts
process(event) {
  if (this.rate >= 1) return event;
  return this.randomness.next() < this.rate ? event : null;
}
```

Default `rate = 1` → pure no-op, **no `next()` call** (asserted — a spying `Randomness` records zero
calls). This is why every Phase 1–7 test passes unchanged: with no `sampling.rate` configured the
sampler never drops and never consumes randomness. Keeps the existing dispatcher/retry RNG sequence
in those tests byte-identical.

### 3. Keep predicate is `next() < rate` (strict `<`)

`rate = 0` → `next() < 0` is false for any `next() ∈ [0,1)` → drop all. `rate = 0.5`, `next() = 0.5`
→ `0.5 < 0.5` false → drop (boundary belongs to the drop side). Standard half-open keep interval
`[0, rate)`; over a uniform stream the keep fraction → `rate`.

### 4. Wiring is one line, sampler **last** — §10 order preserved

`new Pipeline([contextEnricher, new PiiRedactor(config.redact), new RateSampler(randomness,
config.sampleRate)])`. `randomness` is already in scope at `src/sdk.ts:204`. Built inline at the
composition root (`createSdk`) — no `Sdk` change, no DI plumbing.

## Exact typed interfaces / signatures (final shapes)

```ts
// src/config/config.ts   (add field)
sampleRate: number;

// src/config/resolve-config.ts   (add line, alongside redact)
sampleRate: options.sampling?.rate ?? 1,

// src/processing/rate-sampler.ts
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

No `any`, no `as`, no comments, one thing per file.

## TDD sequence (red → green → refactor; typecheck clean at every slice boundary)

> Determinism: sampler's only nondeterminism is the injected `Randomness` — driven by
> `FixedRandomness` and a tiny inline spy. No time, no network, no OTel. Config tests call
> `resolveConfig` directly. Build config first (processor reads `sampleRate`), then the processor,
> then wiring.

### Group A — `sampleRate` resolution (`tests/config/resolve-config-sampling.test.ts`)

**Slice 1 — defaults to `1` when no `sampling` block.** RED: `resolveConfig({ dsn }).sampleRate`
`toBe(1)`. GREEN: add `sampleRate: number` to `SdkConfig`, `sampleRate: options.sampling?.rate ?? 1`
to `resolveConfig`. → passes.

**Slice 2 — passes through `sampling.rate`.** RED: `resolveConfig({ dsn, sampling: { rate: 0.25 }
}).sampleRate` `toBe(0.25)`. GREEN: none (Slice 1 impl).

**Slice 3 — config still frozen.** RED: `Object.isFrozen(resolveConfig({ dsn }))` is `true` (sanity:
new field doesn't break the freeze). GREEN: none.

### Group B — `RateSampler` (`tests/processing/rate-sampler.test.ts`)

Helper: `logEvent` = `{ kind:'log', timestamp:1, context:{service:'s',environment:'e'}, source:'t',
message:'m' }` typed as `TelemetryEvent`.

**Slice 4 — `rate = 1` keeps the event AND makes no `Randomness` call.** RED:
```ts
let calls = 0;
const spy: Randomness = { next: () => { calls++; return 0; }, bytes: (n) => Buffer.alloc(n) };
const out = new RateSampler(spy, 1).process(logEvent);
expect(out).toBe(logEvent);
expect(calls).toBe(0);
```
GREEN: create `RateSampler` with the `rate >= 1` short-circuit + `next() < rate` (final shape). → passes.

**Slice 5 — `rate = 0` drops every event.** RED: `new RateSampler(new FixedRandomness(0), 0)
.process(logEvent)` `toBeNull()` (`0 < 0` false). GREEN: none.

**Slice 6 — threshold at `rate = 0.5` under `FixedRandomness`.** RED:
```ts
expect(new RateSampler(new FixedRandomness(0.4), 0.5).process(logEvent)).toBe(logEvent); // 0.4 < 0.5 keep
expect(new RateSampler(new FixedRandomness(0.6), 0.5).process(logEvent)).toBeNull();      // 0.6 < 0.5 drop
expect(new RateSampler(new FixedRandomness(0.5), 0.5).process(logEvent)).toBeNull();      // boundary -> drop
```
Two `FixedRandomness` instances straddle the threshold + the boundary case proves strict `<`. No real
randomness. GREEN: none.

**Slice 7 — kept event is the same reference (no copy/alloc on the hot path).** RED: `rate = 1` and
`rate = 0.5`+`FixedRandomness(0)` both → `process(logEvent)` `toBe(logEvent)`. GREEN: none.

### Group C — wiring

**Slice 8 — pipeline wiring (`src/sdk.ts`).** RED→GREEN: `new Pipeline([contextEnricher, new
PiiRedactor(config.redact)])` → append `new RateSampler(randomness, config.sampleRate)` (+ import
`RateSampler`). `npm run typecheck` clean. No E2E needed: default `rate = 1` is a verified no-op
(Slice 4), so the existing capture/integration suites already exercise the wired pipeline unchanged.

### Slice 9 — Regression gate

`npm run typecheck && npm test && npm run build`. All Phase 1–7 tests pass unchanged: no test
configures `sampling.rate`, so `sampleRate = 1`, the sampler short-circuits, and no `Randomness` call
is consumed (Decision 2). Zero edits to any pre-existing test file.

## Acceptance gate

```
npm run typecheck   # tsc --noEmit — sampleRate is number (non-null); Processor returns TelemetryEvent | null; zero any/as
npm test            # jest — Groups A–C + Phase 1-7 regression
npm run build       # tsup — ESM + CJS + .d.ts clean
```

Targeted runs while developing:
```
npx jest tests/config/resolve-config-sampling.test.ts
npx jest tests/processing/rate-sampler.test.ts
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `SamplingOptions` gains `rate?` | **already on disk** (Issue 2) — noted in Context |
| `SdkConfig` carries resolved `sampleRate` defaulting to `1`; `resolveConfig` passes it through | Slices 1–2 |
| `RateSampler` keeps all at `rate=1` with **no** `Randomness` call | Slice 4 |
| drops all at `rate=0`; keeps values below threshold at `rate=0.5` under `FixedRandomness` | Slices 5, 6 |
| wired **last** in `Pipeline`, after `PiiRedactor` | Slice 8 |
| range validation of `sampling.rate` | **already on disk** (`validateSampling`, Issue 2) |
| `npm run build` + `npm run typecheck` clean | Acceptance gate |
| All Phase 1–7 tests pass unchanged | Slice 9 |
| Strongly typed (no `any`/`as`), no comments, one thing per file | All files reviewed vs CLAUDE.md |

## Review Order

1. `src/config/config.ts` — resolved `sampleRate: number`
2. `src/config/resolve-config.ts` — `sampleRate: options.sampling?.rate ?? 1`
3. `src/processing/rate-sampler.ts` — `RateSampler`: short-circuit at `rate>=1`, `next() < rate` keep
4. `src/sdk.ts` — `Pipeline([contextEnricher, PiiRedactor, RateSampler])`
5. `tests/config/resolve-config-sampling.test.ts`
6. `tests/processing/rate-sampler.test.ts`
