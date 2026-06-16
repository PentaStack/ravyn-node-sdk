# Issue 3 — Resilient delivery: `RetryPolicy` + `CircuitBreaker` (+ `Randomness` port)

**Type:** AFK · **Slice of** `docs/implementations/phase-2/specs/phase-2-reliable-delivery.md`

## What to build

The headline of Phase 2: make delivery survive a flaky or downed gateway. The `Dispatcher`
gains a `RetryPolicy` (exponential backoff **with injected jitter**) and a `CircuitBreaker`
(`closed → open → half-open`), so a failing export is retried, a sustained failure trips the
breaker to stop hammering the gateway, and a successful probe after cooldown closes it again.

End-to-end behavior:

- `Randomness` port + `SystemRandomness` (`Math.random()`-backed) ship; a fixed fake backs
  tests. Jitter never reads `Math.random()` directly.
- `RetryPolicy` is a **pure function** of attempt + injected `Randomness`: `delayMs(attempt)`
  (exponential backoff capped at `maxDelayMs`, jittered) and `shouldRetry(attempt)` against
  `maxAttempts`. No waiting inside the policy.
- `CircuitBreaker` transitions on the injected `Clock`: opens at a failure threshold, half-opens
  after a cooldown, closes on a successful probe, re-opens on a failed probe.
- The `Dispatcher` ties them together: export fails → retry per policy (delay scheduled via
  `setTimeout`, fake-timed in tests) → retries exhausted → breaker records failure. While the
  breaker is **open**, a pulled batch is **re-queued at the front** (subject to drop-oldest), so
  an open breaker degrades to backpressure, never loss (spec convention 3).

## Acceptance criteria

- [ ] `RetryPolicy.delayMs` produces a deterministic backoff sequence on a fake `Randomness`; capped at `maxDelayMs`; `shouldRetry` honors `maxAttempts` — unit test.
- [ ] `CircuitBreaker` closed → open (threshold) → half-open (cooldown) → closed (probe ok) / open (probe fails) — unit test on a `FakeClock`, no real timers (spec criterion #8).
- [ ] Integration: collector killed then restarted → logs resume arriving; breaker opens under failure and recovers after cooldown (`flaky-delivery.test.ts`, spec criterion #5).
- [ ] Breaker-open re-queues the in-flight batch at the front, bounded by `maxQueueSize` drop-oldest; no silent loss.
- [ ] Jitter comes only from the injected `Randomness`; no direct `Math.random()` anywhere.
- [ ] `RetryPolicy`, `CircuitBreaker`, `Randomness` wired only in `createSdk` and injected.
- [ ] Strongly typed, no comments, one thing per file, role-based names.

## Blocked by

- Issue 1 — Dispatcher seam.
