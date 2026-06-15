# Phase 1 — Walking Skeleton · Issues

Vertical-slice tickets derived from
[`docs/specs/phase-1-walking-skeleton.md`](../../../specs/phase-1-walking-skeleton.md).
Contract: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) · scope:
[`ROADMAP.md`](../../../ROADMAP.md) Phase 1.

Phase 1 is itself the thinnest end-to-end slice (the walking skeleton), so Issue 1 stands up
every architectural seam at least as a stub. Issues 2–5 are thin slices that each cut the full
path again and harden one success criterion. All four depend only on Issue 1 and are parallel.

## Locked conventions (spec Open Questions, accepted recommendations)

The spec's six Open Questions are taken as resolved per their recommendations — no separate
sign-off ticket. These bind every issue below:

1. **Folder layout:** `ARCHITECTURE.md` §6 feature-colocation is canonical; read the CLAUDE.md
   rule as "one thing per file," not "one global `interfaces/` folder."
2. **Clock now:** a minimal `Clock` port + `SystemClock` + a `FakeClock` for tests ship in
   Phase 1. No raw `Date.now()` anywhere.
3. **Linter:** `tsc --strict` is the only static gate; ESLint/Prettier deferred.
4. **Local collector:** a throwaway `node:http` collector over plain `http://localhost` is fine
   for local dev (TLS enforcement is Phase 8).
5. **Facade surface:** ship `init()` + `flush()` only; defer `getLogger()` /
   `captureException()` / `shutdown()`.
6. **`service`/`environment` stamping:** `ConsoleSource` builds the `LogRecord` with a minimal
   `context` from injected config; Phase 5's `ContextEnricher` adds `traceId`/`spanId` later.

## Issues (dependency order)

| #                                   | Title                                                                           | Type | Blocked by | Success criteria |
| ----------------------------------- | ------------------------------------------------------------------------------- | ---- | ---------- | ---------------- |
| [1](./01-walking-skeleton.md)       | Walking skeleton: logged line → stub `Exporter`, no network                     | AFK  | —          | #1, #4           |
| [2](./02-http-delivery-and-demo.md) | Real HTTP delivery + demoable sample app & collector                            | AFK  | 1          | #2               |
| [3](./03-flush-drains-buffer.md)    | `flush()` drains the buffer before resolving                                    | AFK  | 1          | #3               |
| [4](./04-fault-isolation.md)        | Fault isolation: SDK never throws into the host                                 | AFK  | 1          | #6               |
| [5](./05-lifecycle-guarantees.md)   | Lifecycle: no import side-effects · idempotent `init()` · `enabled:false` no-op | AFK  | 1          | #5, #7           |

```
        ┌─────────────────────────────┐
        │ 1 · Walking skeleton (stub) │
        └──────────────┬──────────────┘
            ┌──────┬────┴────┬──────────┐
            ▼      ▼         ▼          ▼
        2·HTTP  3·flush  4·fault   5·lifecycle
```

Success-criteria numbers refer to the spec's **Success Criteria** §. Across all five issues,
the seven criteria are covered: #1+#4 by Issue 1, #2 by Issue 2, #3 by Issue 3, #6 by Issue 4,
#5+#7 by Issue 5.
