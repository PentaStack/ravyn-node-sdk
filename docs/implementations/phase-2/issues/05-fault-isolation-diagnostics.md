# Issue 5 — Systematic fault isolation + `Diagnostics` + internal-error counter

**Type:** AFK · **Slice of** `docs/implementations/phase-2/specs/phase-2-reliable-delivery.md`

## What to build

Promote Phase 1's basic `try/catch` into systematic fault isolation across the whole delivery
layer, and give the SDK a quiet voice for its own failures. Every host-reachable boundary —
`init`, the patched `console.log`, `emit`, `flush`, `shutdown`, the signal handlers, and every
async path in the `Dispatcher` (queue, batcher, compressor, retry, breaker, exporter) — is
wrapped in `guard()`/`guardAsync()` so an SDK fault degrades the SDK and never the host.

End-to-end behavior:

- `Diagnostics` writes to the **original** stderr (captured before any patching), is gated by a
  `debug` config flag, and **scrubs secrets** — it never echoes the DSN or public key.
- An internal-error counter increments whenever `guard` swallows a fault, so the SDK can report
  its own health without destabilizing the app.
- Async rejections from the `Dispatcher` never surface to the host — they are retried, counted,
  or dropped per policy, never re-thrown.

> Sequence this **after** Issues 2–4 so it guards the collaborators they introduce; it only
> hard-depends on Issue 1.

## Acceptance criteria

- [ ] Forcing each collaborator (queue, compressor, exporter, breaker) to throw leaves the host call returning normally and the process alive (spec criterion #7).
- [ ] Every host-reachable boundary listed above is wrapped in `guard`/`guardAsync`.
- [ ] The internal-error counter increments on each swallowed fault.
- [ ] `Diagnostics` is `debug`-gated, writes to the original stderr, and never leaks the DSN / public key (asserted).
- [ ] `debug` flag resolved in `resolveConfig`.
- [ ] Strongly typed, no comments, one thing per file, role-based names.

## Blocked by

- Issue 1 — Dispatcher seam. (Sequence after Issues 2–4.)
