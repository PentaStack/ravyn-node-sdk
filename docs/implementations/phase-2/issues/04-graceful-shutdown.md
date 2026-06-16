# Issue 4 — Graceful shutdown: `Lifecycle` (SIGTERM/SIGINT) + facade `shutdown()`

**Type:** AFK · **Slice of** `docs/implementations/phase-2/specs/phase-2-reliable-delivery.md`

## What to build

Make sure nothing already queued is lost when the process stops. A `Lifecycle` registers
`SIGTERM`/`SIGINT` handlers that drain the `Dispatcher` within a bounded timeout before exit,
and the facade gains `shutdown()`.

End-to-end behavior:

- `Lifecycle` registers signal handlers in `createSdk` (still no import-time side effects — they
  attach only at `init()`), draining the queue on signal, and runs the drain **once** even on
  repeated signals.
- Facade `flush()` keeps Phase 1 semantics: drain everything currently queued and await it —
  non-terminal (spec convention 2).
- Facade `shutdown()` = flush + teardown (remove signal handlers, stop the `Batcher` interval)
  and is **idempotent** (spec convention 2).
- Drain is bounded by a timeout so shutdown cannot hang the host.

## Acceptance criteria

- [ ] On `SIGTERM`/`SIGINT`, the queue drains within a bounded timeout before the process exits; queued events are not lost (`shutdown-flush.test.ts`, spec criterion #6).
- [ ] `shutdown()` flushes, tears down signal handlers + the `Batcher` interval, and is idempotent (repeat calls are a safe no-op).
- [ ] `flush()` remains drain-and-await, non-terminal; both are wrapped in `guardAsync`.
- [ ] Signal handlers attach only at `init()`/`createSdk` — no side effects on import.
- [ ] Tests use `FakeClock` + fake timers; no real timers and no real signals leaking across tests.
- [ ] Strongly typed, no comments, one thing per file, role-based names.

## Blocked by

- Issue 1 — Dispatcher seam.
