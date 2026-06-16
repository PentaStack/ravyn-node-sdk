# Phase 3 — Errors · Issues

Vertical-slice tickets derived from
[`../specs/phase-3-errors.md`](../specs/phase-3-errors.md).
Contract: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §7 · scope:
[`ROADMAP.md`](../../../ROADMAP.md) Phase 3. Builds on the Phase 2 reliable-delivery layer.

Phase 3 adds the errors signal riding on the now-reliable `Dispatcher`: a new `ErrorEvent`
model, a stack parser, `GlobalErrorHooks` for `uncaughtException`/`unhandledRejection`, and a
manual `captureException()` on the facade. The three issues form a linear chain — each is a
thin vertical slice through every layer, demoable or verifiable on its own.

## Locked conventions (spec Open Questions, accepted recommendations)

The spec's five Open Questions are resolved per their recommendations — no separate sign-off
ticket. These bind every issue below:

1. **`ErrorEvent` carries no `level` in Phase 3.** `fatal: boolean` is the only severity
   distinction errors need now; `LogLevel` lands together on `LogRecord` + `ErrorEvent` when
   `LevelFilter` ships in Phase 8.
2. **Stack parsing via regex over `Error.stack`.** `Error.prepareStackTrace` is a process-wide
   mutation and is off-limits; a pure regex `parseStack` is local, side-effect-free, and zero-dep.
3. **Fatal flush reuses the existing drain path.** `GlobalErrorHooks` calls the same bounded
   drain `Lifecycle` uses (injected as `() => Promise<void>`) — no new flush machinery.
4. **Global error capture is default-on, no config toggle in Phase 3.** YAGNI; add
   `errors: { captureUncaught, exitOnUncaught }` only when a real consumer needs to opt out.
5. **`captureException` is included in Phase 3** as the trivial manual counterpart to the
   hooks — it completes the errors signal's public surface for near-zero extra cost.

## Issues (dependency order)

| #                                              | Title                                                                 | Type | Blocked by | Success criteria |
| ---------------------------------------------- | --------------------------------------------------------------------- | ---- | ---------- | ---------------- |
| [1](./01-pure-conversion-layer.md)             | Pure conversion layer: `StackFrame`, `ErrorEvent`, `parseStack`, `toErrorEvent` | AFK  | —          | #2, #3           |
| [2](./02-global-error-hooks.md)                | `GlobalErrorHooks`: injectable ports + uncaught/unhandled handlers    | AFK  | 1          | #4, #5, #7       |
| [3](./03-capture-exception-wiring-demo.md)     | `captureException` + `createSdk` wiring + sample-app demo            | AFK  | 2          | #6, #9           |

```
1 · Pure conversion (StackFrame, ErrorEvent, parseStack, toErrorEvent)
        ↓
2 · GlobalErrorHooks (ProcessErrors/ProcessExit ports + integration tests)
        ↓
3 · captureException + createSdk wiring + sample-app demo
```

Success-criteria numbers refer to the spec's **Success Criteria** §. Criteria #1 (clean
build/typecheck) and #8 (no Phase 1/2 regressions) are cross-cutting acceptance criteria baked
into every issue, not separate tickets.
