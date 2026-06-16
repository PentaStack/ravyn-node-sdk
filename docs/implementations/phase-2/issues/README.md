# Phase 2 — Reliable Delivery · Issues

Vertical-slice tickets derived from
[`../specs/phase-2-reliable-delivery.md`](../specs/phase-2-reliable-delivery.md).
Contract: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §11 · scope:
[`ROADMAP.md`](../../../ROADMAP.md) Phase 2. Builds on the Phase 1 walking skeleton.

Phase 2 hardens the pipe before widening it: logs stay the only signal while the naive Phase 1
sender becomes the real `Dispatcher`. Issue 1 is the tracer bullet that re-seams the delivery
layer end-to-end; Issues 2–5 each cut the full path again and harden one concern. All four
depend only on Issue 1 and are parallel (with Issue 5 best sequenced last — it guards what 2–4
add).

## Locked conventions (spec Open Questions, accepted recommendations)

The spec's five Open Questions are resolved per their recommendations — no separate sign-off
ticket. These bind every issue below:

1. **Timer testing:** Jest **fake timers** drive the `Batcher` interval and retry delay (real
   `setTimeout` in production). No injected `Timer` port — the hard logic is already pure.
2. **Facade semantics:** `flush()` = drain-and-await (non-terminal); `shutdown()` = flush +
   teardown + **idempotent**. Both wrapped in `guardAsync`.
3. **Breaker open:** re-queue the in-flight batch at the **front** (subject to drop-oldest) so an
   open breaker degrades to backpressure, never loss.
4. **Transport defaults:** `maxBatchSize: 100`, `flushIntervalMs: 5000`, `maxQueueSize: 10_000`;
   `retry` (base/max delay, max attempts) and `breaker` (threshold, cooldown) get internal defaults.
5. **Envelope assembly:** moves into the `Dispatcher` at the batch boundary (`sentAt` from
   `Clock`); `Sdk.emit` just runs the pipeline and enqueues.

`Clock` + `SystemClock` and `guard()` / `guardAsync()` already shipped in Phase 1 — Phase 2
consumes them, it does not rebuild them.

## Issues (dependency order)

| #                                       | Title                                                                         | Type | Blocked by | Success criteria |
| --------------------------------------- | ----------------------------------------------------------------------------- | ---- | ---------- | ---------------- |
| [1](./01-dispatcher-seam.md)            | Dispatcher seam: `EventQueue` + `Batcher` + `Dispatcher` replace naive sender | AFK  | —          | #2, #3, #9       |
| [2](./02-compression.md)                | Compression: gzip the batch + `Content-Encoding`, collector decodes           | AFK  | 1          | #4               |
| [3](./03-resilient-delivery.md)         | Resilient delivery: `RetryPolicy` + `CircuitBreaker` (+ `Randomness` port)     | AFK  | 1          | #5               |
| [4](./04-graceful-shutdown.md)          | Graceful shutdown: `Lifecycle` (SIGTERM/SIGINT) + facade `shutdown()`          | AFK  | 1          | #6               |
| [5](./05-fault-isolation-diagnostics.md)| Systematic fault isolation + `Diagnostics` + internal-error counter           | AFK  | 1          | #7               |

```
        ┌──────────────────────────────────────┐
        │ 1 · Dispatcher seam (queue+batch+disp)│
        └───────────────────┬──────────────────┘
            ┌──────┬─────────┼─────────┬─────────┐
            ▼      ▼         ▼          ▼
        2·gzip  3·retry/   4·shutdown  5·fault/
                breaker                diagnostics
```

Success-criteria numbers refer to the spec's **Success Criteria** §. Across the five issues:
#2+#3+#9 by Issue 1, #4 by Issue 2, #5 by Issue 3, #6 by Issue 4, #7 by Issue 5. Criterion #8
(determinism — injected `Clock` + fake `Randomness` + Jest fake timers) and #1 (clean
build/typecheck) are cross-cutting acceptance criteria baked into every issue, not separate
tickets.
