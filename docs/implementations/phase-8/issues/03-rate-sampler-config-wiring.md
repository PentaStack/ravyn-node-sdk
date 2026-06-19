# Issue 3 — RateSampler + `sampling.rate` config + pipeline wiring

**Type:** AFK · **Slice of** `docs/implementations/phase-8/specs/phase-8-processing-security.md`

## What to build

Cut volume early, deterministically testable. A new `sampling.rate` option flows through
`resolveConfig`; a `RateSampler` `Processor` keeps an event with probability `rate` using the
**injected `Randomness`** seam (§3 principle 6 — no hidden randomness), dropping otherwise. It
sits **last** in the chain (enrich → redact → sample), so we never sample away data we'd have
dropped. Default `rate = 1` makes it a no-op unless configured.

> Q4 default (from spec): one pipeline-wide drop ratio for logs+errors, no sampling metadata on
> sampled-in events. Revisit per-kind ratios only on a concrete requirement.

**Config:**

- `src/config/sampling-options.ts` — add `rate?: number` (alongside the existing `traces?`).
- `src/config/config.ts` — add resolved `sampleRate: number`.
- `src/config/resolve-config.ts` — resolve `sampleRate` from `options.sampling?.rate ?? 1`.
  (Range validation is owned by `validateOptions` from Issue 2; if Issue 2 has not merged,
  add the `sampling.rate` ratio check alongside this work.)

**`RateSampler` (`src/processing/rate-sampler.ts`):**

- Implements `Processor`. Constructor `(randomness: Randomness, rate: number)`.
- `process(event)`: `rate >= 1` → return the event (no RNG call); else
  `randomness.next() < rate ? event : null`.

**Pipeline wiring (`src/sdk.ts`):**

- Register `new RateSampler(randomness, config.sampleRate)` as the **last** processor in the
  `Pipeline` (after `PiiRedactor`). `LevelFilter` will later slot between them when its deferred
  level work lands.

## Acceptance criteria

- [ ] `SamplingOptions` gains `rate?`; `SdkConfig` carries resolved `sampleRate` defaulting to
  `1`; `resolveConfig` passes it through — asserted by a config test.
- [ ] `RateSampler` keeps all events at `rate = 1` (and makes **no** `Randomness` call), drops
  all at `rate = 0`, and keeps exactly the values below the threshold at `rate = 0.5` under
  `FixedRandomness` — asserted by `rate-sampler.test.ts`. No real randomness.
- [ ] `RateSampler` is wired last in the `Pipeline`, after `PiiRedactor`.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1–7 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

- Issue 1 (shares the `resolveConfig` resolution additions and the `Pipeline` array wiring).
