# Issue 4 — Fault isolation: SDK never throws into the host

**Type:** AFK · **Slice of** `docs/specs/phase-1-walking-skeleton.md`

## What to build

Wrap every host-reachable boundary — `init()`, the patched `console.log`, `Sink.emit`, and
`export` — in the `guard()` seam (basic `try/catch` for Phase 1) so an SDK fault degrades the
SDK and never the app. Forcing the stub `Exporter` and the `emit` path to throw must leave the
host call returning normally and the process alive, with the original `console.log` output
unaffected.

## Acceptance criteria

- [ ] `init()`, the patched `console.log`, `emit`, and `export` are each wrapped so SDK exceptions are caught (the `guard()` seam).
- [ ] Test: the stub `Exporter` throws on export → the host `console.log` call returns normally and the process does not crash (spec criterion #6).
- [ ] Test: the `emit` path throws → the patched `console.log` still returns and the original `console.log` output is unaffected.
- [ ] Swallowed faults do not surface to the host and never leak the DSN / public key in any diagnostic.

## Blocked by

- Issue 1 — Walking skeleton.
