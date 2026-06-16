# Spec: Phase 2 — Reliable Delivery

> Status: **DRAFT — awaiting human approval.** This is the Specify phase only. No Plan,
> Tasks, or implementation until this spec is approved. Companion to
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) (the contract) and
> [`../../../ROADMAP.md`](../../../ROADMAP.md) Phase 2 (the scope). Builds directly on the
> Phase 1 walking skeleton ([`../../phase-1/specs/phase-1-walking-skeleton.md`](../../phase-1/specs/phase-1-walking-skeleton.md)).

## Objective

Turn the naive Phase 1 sender into the real `Dispatcher` so log data survives bad networks
and process shutdowns. Logs remain the only signal — we **harden the pipe before widening
it**. The walking skeleton already POSTs a log line to a collector; Phase 2 makes that POST
**bounded, batched, compressed, retried, circuit-broken, and flushed on shutdown**, with
every host-reachable boundary systematically guarded and every timing/randomness source
injected.

**User:** the SDK author (us), validating that delivery is resilient. **Success looks
like:** the Phase 2 success criteria below all pass — logs keep flowing across a collector
restart, and a `SIGTERM` loses nothing already flushable.

**In scope (ROADMAP Phase 2):** `EventQueue` (bounded, drop-oldest, dropped counter);
`Batcher` (flush on size or interval); `Compressor` (gzip); `RetryPolicy` (backoff +
injected jitter); `CircuitBreaker` (closed → open → half-open); `Dispatcher` (orchestrates
the chain); graceful shutdown on `SIGTERM`/`SIGINT`; systematic `guard()` at every host
boundary; `Diagnostics` (debug-gated, original stderr); the already-present injectable
`Clock` is now consumed throughout the delivery layer.

**Already shipped in Phase 1 (consumed, not rebuilt):** `Clock` + `SystemClock` (pulled
forward), `guard()` / `guardAsync()`, `Sdk` (the `Sink`), pass-through `Pipeline`,
`HttpExporter`, `ConsoleSource`, `Dsn`, `Envelope`/`LogRecord` model, `init()` + `flush()`
facade, sample app + collector.

**Explicitly out of scope (deferred):** errors / `ErrorEvent` / `GlobalErrorHooks`
(Phase 3) · Pino/Winston/Stdout sources + `BaseLogSource` (Phase 4) · request context &
framework integrations (Phase 5) · traces (6) · metrics (7) · PII redaction, `LevelFilter`,
`RateSampler`, full `resolveConfig` precedence, TLS enforcement (Phase 8) · subpath exports
& `Noop*` wiring for `enabled:false` call sites (Phase 9) · disk-backed `EventQueue` (only
if restart-durability is ever required; designed for behind the interface).

## Tech Stack

- **Language:** TypeScript, `strict` mode. Zero-tolerance rules from
  [`../../../CLAUDE.md`](../../../CLAUDE.md) apply (no `any`/`as`, no comments, one thing per
  file, role-based names, SOLID, reuse via `Pick`/`Omit`/`Partial`).
- **Runtime:** Node 18+ (global `fetch`, `node:zlib` for gzip, `process.on` signals).
- **Build:** **tsup** — dual ESM + CJS + `.d.ts` (unchanged from Phase 1).
- **Run:** **tsx** for the sample app and collector.
- **Test:** **Jest**, with **fake timers** for interval/retry scheduling (see Testing
  Strategy + Open Questions).
- **Runtime dependencies:** still **none**. gzip uses `node:zlib`; transport uses global
  `fetch`. No new third-party deps in Phase 2.

## Commands

```
Build:        npm run build          # tsup → dist/ (ESM + CJS + .d.ts)
Type-check:   npm run typecheck      # tsc --noEmit
Test:         npm test               # jest
Single test:  npx jest <path> -t "<test name>"
Dev app:      npm run dev            # tsx sample-app/index.ts
Collector:    npm run collector      # tsx sample-app/collector.ts (throwaway sink)
```

> Unchanged from Phase 1. `npm run typecheck` remains the standing static gate (no linter
> decision yet — see Phase 1 Open Question 3, still open).

## Project Structure

Files follow `ARCHITECTURE.md` §6 and §11, scoped to what Phase 2 ships. Each file is one
thing. **New** files are marked; **swapped** files replace a Phase 1 stub.

```
src/
  index.ts                         # facade: + shutdown()                         (extended)
  sdk.ts                           # Sdk now holds Dispatcher, not buffer+exporter (swapped)
  config/
    options.ts                     # + transport { maxBatchSize, flushIntervalMs,
                                    #   maxQueueSize }, + debug                    (extended)
    config.ts                      # + resolved transport + debug                 (extended)
    resolve-config.ts              # + transport defaults + debug (full precedence
                                    #   still Phase 8)                            (extended)
  delivery/
    exporter.ts                    # Exporter port + ExportResult (unchanged interface)
    http-exporter.ts               # + gzip body + Content-Encoding header        (extended)
    event-queue.ts                 # bounded FIFO, drop-oldest, dropped counter   (NEW, swaps event-buffer)
    batcher.ts                     # flush on maxBatchSize OR flushIntervalMs     (NEW)
    compressor.ts                  # gzip a batch payload                         (NEW)
    retry-policy.ts                # backoff delay for attempt n + injected jitter(NEW)
    circuit-breaker.ts             # closed → open → half-open                    (NEW)
    dispatcher.ts                  # orchestrates queue → batch → gzip →
                                    #   breaker/retry → exporter                  (NEW)
  foundation/
    clock.ts                       # Clock port                                   (Phase 1)
    system-clock.ts                # SystemClock                                  (Phase 1)
    guard.ts                       # guard() / guardAsync()                       (Phase 1)
    randomness.ts                  # Randomness port (jitter source)             (NEW)
    system-randomness.ts           # Math.random()-backed Randomness              (NEW)
    diagnostics.ts                 # debug-gated; writes to ORIGINAL stderr       (NEW)
    lifecycle.ts                   # SIGTERM/SIGINT → flush, once                 (NEW)
  processing/
    pipeline.ts                    # unchanged (still pass-through)
  model/ ...                       # unchanged

sample-app/
  index.ts                         # unchanged demo; exercised against a flaky collector
  collector.ts                     # may gain a "fail N times then 200" toggle for the demo

tests/
  unit/
    retry-policy.test.ts           # backoff sequence on fake randomness (NEW)
    circuit-breaker.test.ts        # state transitions on fake Clock (NEW)
    event-queue.test.ts            # bounded drop-oldest + dropped counter (NEW)
  integration/
    log-line.test.ts               # Phase 1 test, still green
    flaky-delivery.test.ts         # retry + breaker recover a failing exporter (NEW)
    shutdown-flush.test.ts         # SIGTERM drains the queue before exit (NEW)
```

> `event-buffer.ts` is **removed**, replaced by `event-queue.ts` — the canonical "swap a
> stub for the real thing" from the ROADMAP, behind the same delivery seam. `in-memory-exporter.ts`
> stays as the test stub. `BaseLogSource` and extra sources remain Phase 4.

## Code Style

One real snippet beats prose. Pure policy + injected `Clock`/`Randomness`, strongly typed,
no comments, role-based names, collaborators injected (wired only in `createSdk`):

```ts
export class RetryPolicy {
  constructor(
    private readonly randomness: Randomness,
    private readonly baseDelayMs: number,
    private readonly maxDelayMs: number,
    private readonly maxAttempts: number
  ) {}

  shouldRetry(attempt: number): boolean {
    return attempt < this.maxAttempts;
  }

  delayMs(attempt: number): number {
    const exponential = this.baseDelayMs * 2 ** attempt;
    const capped = Math.min(exponential, this.maxDelayMs);
    return capped * (0.5 + this.randomness.next() * 0.5);
  }
}
```

Conventions: hard logic (`RetryPolicy`, `CircuitBreaker`, `EventQueue`) is a **pure function
of its inputs + injected `Clock`/`Randomness`** so it tests with no real time or network; the
`Dispatcher` is the only async orchestrator; `unknown` over `any`; no casts; frozen value
objects; `Diagnostics` never echoes the DSN/public key.

## Testing Strategy

- **Framework:** Jest. Tests in `tests/`, mirroring `src/`.
- **Phase 2 deliverable (ROADMAP "Done when"):**
  - **Unit:** `RetryPolicy` (backoff sequence is deterministic on **fake `Randomness`**),
    `CircuitBreaker` (closed → open → half-open transitions on a **fake `Clock`**),
    `EventQueue` (overflow drops **oldest** and increments the dropped counter).
  - **Integration:** logs keep flowing after the collector is killed and restarted (breaker
    opens then recovers); a `SIGTERM` mid-batch loses nothing already in the queue.
- **Determinism:** no real timers, no real sockets. Pure policies take injected `Clock` +
  `Randomness`. The `Batcher` interval and `Dispatcher` retry delay use real `setTimeout` in
  production but are driven by **Jest fake timers** in tests (see Open Question 1).
- **Coverage:** 85% program-wide target (`ARCHITECTURE.md` §18). Phase 2 is where the hard
  delivery logic lands, so this is the first phase that meaningfully moves the number.
- **Contract suites** (`LogSource`, `Exporter`, `Integration`) still begin when a port gets
  its second real implementation (Phase 4+), not now.

## Boundaries

**Always:**

- Follow `ARCHITECTURE.md` §11; wire collaborators only in `createSdk`; inject via constructor.
- Strongly typed, no comments, one thing per file, role-based names.
- Wrap every host-reachable boundary (`init`, the patched `console.log`, `emit`, `flush`,
  `shutdown`, signal handlers) in `guard()`/`guardAsync()` — the SDK never throws into the host.
- Take all time from the injected `Clock` and all jitter from the injected `Randomness`.
- `Diagnostics` writes to the **original** stderr, is gated by `debug`, and scrubs secrets.
- Run `npm run typecheck` and `npm test` before any commit.

**Ask first:**

- Adding any dependency (Phase 2 target is still **zero** runtime deps).
- Changing the wire `Envelope` shape or adding transport headers beyond `Content-Encoding`.
- The fake-timer vs. injected-`Timer`-port decision (Open Question 1) — it changes the
  collaborator graph.
- Deviating from the §6/§11 layout, or pulling a later-phase feature forward.

**Never:**

- Block the host event loop on delivery — the queue absorbs bursts; the host returns immediately.
- Throw into the host from SDK code, including async rejections from the `Dispatcher`.
- Drop data **silently** — every overflow drop increments the visible counter.
- Log or echo the DSN / public key (not even in `Diagnostics`).
- Add Phase 3+ machinery (errors, extra sources, other signals, PII) here.
- Reach for a global or `new` a collaborator outside `createSdk`.
- Use real network, real timers, or real randomness in tests.

## Success Criteria

1. `npm run build` and `npm run typecheck` are clean (zero type errors).
2. **Bounded buffer:** with `maxQueueSize` exceeded, the **oldest** events are dropped and a
   dropped counter reflects the count — asserted by `event-queue.test.ts`.
3. **Batching:** the `Dispatcher` POSTs when `maxBatchSize` is reached **or** `flushIntervalMs`
   elapses, whichever first — asserted with fake timers.
4. **Compression:** the POST body is gzip and carries `Content-Encoding: gzip`; the collector
   decodes it back to the canonical `Envelope`.
5. **Retry + breaker recovery (the headline demo):** with the collector killed and restarted,
   logs resume arriving — the breaker opens under failure, half-opens after cooldown, and
   closes on a successful probe. Backoff uses injected jitter (`flaky-delivery.test.ts`).
6. **Graceful shutdown:** on `SIGTERM`/`SIGINT` (and `await shutdown()`), the queue drains
   within a bounded timeout before the process exits; nothing already queued is lost
   (`shutdown-flush.test.ts`). Shutdown is idempotent.
7. **Fault isolation (systematic):** force each collaborator (queue, compressor, exporter,
   breaker) to throw; every host call still returns normally, the process does not crash, and
   the internal-error counter increments.
8. **Determinism:** all new unit tests pass on injected `Clock` + fake `Randomness` + Jest
   fake timers — no real wall-clock, sockets, or `Math.random()`.
9. The Phase 1 integration test (`log-line.test.ts`) still passes unchanged.

## Open Questions

These need a human decision before/at approval — recommendations included.

1. **How are the `Batcher` interval and retry delay driven in tests?** Pure policies
   (`RetryPolicy.delayMs`, `CircuitBreaker` transitions) are testable via injected
   `Clock`/`Randomness`, but the **actual waiting** (`flushIntervalMs`, the delay before a
   retry) needs `setTimeout`. Two options: (a) **Jest fake timers** around real `setTimeout` —
   no new abstraction; or (b) a thin injected **`Timer`/`Scheduler` port** — fully DI-consistent
   but one more collaborator. **Recommendation:** (a) Jest fake timers. The hard logic is
   already pure and unit-tested directly; the `Dispatcher`'s scheduling is thin orchestration
   that fake timers cover without adding a port. Adopt (b) only if a later phase needs to swap
   the timer (it does not on the roadmap).
2. **Does `flush()` semantics change?** Phase 1 `flush()` drains immediately. With a
   `Dispatcher`, `flush()` should mean "deliver everything currently queued and await it,"
   distinct from `shutdown()` ("flush **and** stop accepting, remove signal handlers").
   **Recommendation:** keep `flush()` as drain-and-await (non-terminal); add `shutdown()` as
   flush + teardown + idempotent. Both wrapped in `guardAsync`.
3. **On `CircuitBreaker` open, re-queue or drop the in-flight batch?** When the breaker is
   open, a batch pulled from the queue has nowhere to go. **Recommendation:** re-queue at the
   front (subject to `maxQueueSize` drop-oldest) so an open breaker degrades to backpressure,
   not loss — matching §11's "delivery problems are the SDK's problem."
4. **Default transport values.** `ARCHITECTURE.md` §15 shows `maxBatchSize: 100`,
   `flushIntervalMs: 5000`, `maxQueueSize: 10_000`. **Recommendation:** adopt those as the
   Phase 2 defaults in `resolveConfig`; expose `retry` (base/max delay, max attempts) and
   `breaker` (failure threshold, cooldown) with sensible internal defaults, configurable later.
5. **Does `Sdk.emit` still build the `Envelope`?** In Phase 1 `Sdk.deliver()` builds the
   envelope. With a `Dispatcher`, envelope assembly (with `sentAt` from `Clock`) belongs in the
   `Dispatcher` at the batch boundary, not in `Sdk`. **Recommendation:** move envelope assembly
   into the `Dispatcher`; `Sdk.emit` just runs the pipeline and enqueues. Confirm this
   re-seam is acceptable (it is additive, no model change).
