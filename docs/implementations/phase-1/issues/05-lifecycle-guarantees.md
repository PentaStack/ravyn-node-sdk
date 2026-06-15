# Issue 5 — Lifecycle: no import side-effects · idempotent `init()` · `enabled:false` no-op

**Type:** AFK · **Slice of** `docs/specs/phase-1-walking-skeleton.md`

## What to build

Guarantee import purity and a safe `init()` lifecycle. Importing the package patches nothing and
opens nothing — `console.log` stays the original reference until `init()` is called. `init()` is
idempotent: a second call is a no-op and does not double-patch `console.log` or re-install
sources. `init({ enabled: false })` is a full no-op — nothing patched, nothing wired — and
`flush()` stays safe to call.

## Acceptance criteria

- [ ] Test: after importing the package, `console.log` is strictly `===` its original reference until `init()` runs (spec criterion #5).
- [ ] Test: calling `init()` twice patches `console.log` / installs sources only once (idempotent) (spec criterion #7).
- [ ] Test: `init({ enabled: false })` patches nothing and opens nothing, and `flush()` is a safe no-op (spec criterion #7).
- [ ] No global state is read or mutated outside `createSdk`; lifecycle state is held on the wired `Sdk`.

## Blocked by

- Issue 1 — Walking skeleton.
