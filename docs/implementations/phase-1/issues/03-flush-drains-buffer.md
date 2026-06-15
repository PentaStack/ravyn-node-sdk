# Issue 3 — `flush()` drains the buffer before resolving

**Type:** AFK · **Slice of** `docs/specs/phase-1-walking-skeleton.md`

## What to build

Add `flush()` to the `index` facade. `await flush()` drains the in-memory `EventBuffer` —
exporting the pending batch through the wired `Exporter` — and only resolves **after** that
export settles. The drain mechanism is exporter-agnostic, so it can be proven against the stub
`Exporter` from Issue 1; once Issue 2 lands, `flush()` is observably a real POST. `flush()` is
itself guarded and never throws into the host.

## Acceptance criteria

- [ ] The `index` facade exports `flush(): Promise<void>`.
- [ ] `await flush()` drains `EventBuffer` (exports the pending batch) **before** the promise resolves (spec criterion #3).
- [ ] After `flush()` resolves, the buffer is empty.
- [ ] A test proves the ordering — the export completes before the `flush()` promise resolves — using `FakeClock` and a controllable stub `Exporter`, with no real network or timers.
- [ ] `flush()` is guarded: an export failure leaves it resolving normally and never throws into the host.

## Blocked by

- Issue 1 — Walking skeleton.
