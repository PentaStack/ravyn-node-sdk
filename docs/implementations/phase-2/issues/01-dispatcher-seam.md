# Issue 1 — Dispatcher seam: `EventQueue` + `Batcher` + `Dispatcher` replace the naive sender

**Type:** AFK · **Slice of** `docs/implementations/phase-2/specs/phase-2-reliable-delivery.md`

## What to build

The foundational re-seam of the delivery layer: swap Phase 1's `EventBuffer` + inline
`Sdk.deliver()` for the real `Dispatcher` chain, so delivery is bounded and batched while the
host returns immediately. This is the Phase 2 tracer bullet — it re-cuts the whole
`console.log → Sdk → Pipeline → delivery → collector` path through the new shapes, with gzip,
retry, and breaker deliberately left for Issues 2–3.

End-to-end behavior:

- `Sdk.emit` runs the pass-through `Pipeline` then **enqueues** the survivor into `EventQueue`.
  It no longer builds the `Envelope` (per locked convention 5).
- `EventQueue` is a **bounded FIFO**: on overflow it drops the **oldest** event and increments
  a visible dropped counter (never silent). Bound is `maxQueueSize`.
- `Batcher` flushes a batch when `maxBatchSize` is reached **or** `flushIntervalMs` elapses,
  whichever first. The interval uses real `setTimeout` in production, Jest fake timers in tests.
- `Dispatcher` orchestrates queue → batch → exporter: it pulls a batch, **assembles the
  `Envelope`** (`sentAt` from the injected `Clock`, `sdk` meta, the batch events), and hands it
  to the existing `HttpExporter`. The Phase 1 wire shape is unchanged.
- `createSdk` wires `EventQueue`, `Batcher`, `Dispatcher` and injects them into `Sdk`; nothing
  is constructed outside the composition root. `flush()` drains via the `Dispatcher`.

`Clock` and `guard()`/`guardAsync()` already exist from Phase 1 and are consumed, not rebuilt.
gzip (Issue 2), retry/breaker (Issue 3), shutdown (Issue 4), and `Diagnostics` (Issue 5) are
**not** in this issue.

## Acceptance criteria

- [ ] `Sdk.emit` runs the pipeline then enqueues; envelope assembly lives in the `Dispatcher` (spec convention 5).
- [ ] `EventQueue` overflow drops the **oldest** event and increments a dropped counter — unit test on a small `maxQueueSize` (spec criterion #2).
- [ ] `Batcher` flushes on `maxBatchSize` reached **or** `flushIntervalMs` elapsed — asserted with Jest fake timers, no real timers (spec criterion #3).
- [ ] Defaults `maxBatchSize: 100`, `flushIntervalMs: 5000`, `maxQueueSize: 10_000` resolved in `resolveConfig` from a new `transport` options block (spec convention 4).
- [ ] `sentAt` and any timing come from the injected `Clock`; tests use a `FakeClock`.
- [ ] `event-buffer.ts` is removed; `in-memory-exporter.ts` remains as the test stub.
- [ ] All collaborators wired **only** in `createSdk` and injected via constructor; no globals.
- [ ] The Phase 1 integration test (`log-line.test.ts`) still passes unchanged (spec criterion #9).
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file, role-based names.

## Blocked by

- None — can start immediately.
