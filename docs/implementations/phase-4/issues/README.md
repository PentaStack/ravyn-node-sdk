# Phase 4 — Full Log Capture · Issues

Vertical-slice tickets derived from
[`../specs/phase-4-full-log-capture.md`](../specs/phase-4-full-log-capture.md).
Contract: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §9 · scope:
[`ROADMAP.md`](../../../ROADMAP.md) Phase 4. Builds on the Phase 3 error-capture layer.

Phase 4 completes the logs signal: a `BaseLogSource` Template Method base owns
install/dispose bookkeeping once; `PinoSource` and `WinstonSource` capture structured fields;
`StdoutSource` catches everything else at the byte level. The four issues form a linear chain
— each is a thin vertical slice through every layer, demoable or verifiable on its own.

## Locked conventions (spec Open Questions, accepted recommendations)

The spec's six Open Questions are resolved per their recommendations — no separate sign-off
ticket. These bind every issue below:

1. **`LogLevel` deferred to Phase 8.** Pino and Winston levels stay in `attributes` for now
   (e.g., `{ level: 'info' }`). `LogRecord` gains no `level` field until `LevelFilter` lands;
   `ErrorEvent` follows at the same time.
2. **`StdoutSource` dedup via `isStructuredLogLine`.** A pure predicate checks whether a
   JSON-parsed stdout write looks like Pino output (`'msg' in parsed`) or Winston output
   (`'message' in parsed && 'level' in parsed`); if so, `StdoutSource` skips it (the
   structured adapter handles it). Acknowledged heuristic; revisit only if a real consumer
   hits a false positive/negative.
3. **`PinoSource` user API: `sdk.getPinoDestination()` / `sdk.getWinstonTransport()`.** The
   `Sdk` class (not the public facade) exposes these two methods so users can wire their
   loggers after `init()`. `doInstall()` for both structured adapters is a no-op at the
   source level; `createSdk` calls `winston.add(winstonSource)` and returns the `Sdk`
   instance with `getPinoDestination()` accessible.
4. **Load-order guard is CJS-only / best-effort in ESM.** `detectEarlyLoad` short-circuits
   silently when `require.cache` is `undefined` (pure ESM environment). No throw, no warning.
5. **`fs.write`/`fs.writeSync` patch deferred to Phase 9.** `StdoutSource` patches only
   `process.stdout.write` in Phase 4. The fs-level patch is designed for but not built.
6. **`LogSource` interface stays `install(): void`.** `Sink` arrives via constructor (DI
   principle 3 — wiring only in `createSdk`). The architecture diagram's `install(sink)` was
   illustrative; constructor injection is the established pattern.

## Issues (dependency order)

| #                                         | Title                                                                        | Type | Blocked by | Success criteria |
| ----------------------------------------- | ---------------------------------------------------------------------------- | ---- | ---------- | ---------------- |
| [1](./01-model-foundation.md)             | Model foundation: `Attributes` type, `LogRecord` extension, `FakeSink`      | AFK  | —          | #8               |
| [2](./02-base-log-source-contract.md)     | `BaseLogSource` + `ConsoleSource` refactor + `LogSource` contract suite      | AFK  | 1          | #2 (partial), #10 |
| [3](./03-structured-adapters.md)          | `PinoSource` + `WinstonSource` + load-order guard + `createSdk` wiring      | AFK  | 2          | #2, #3, #4, #7   |
| [4](./04-stdout-source-integration-demo.md) | `StdoutSource` + full integration test + sample-app demo                   | AFK  | 3          | #2, #5, #6, #9   |

```
1 · Model foundation (Attributes, LogRecord.attributes?, FakeSink)
        ↓
2 · BaseLogSource + ConsoleSource refactor + contract suite (ConsoleSource leg)
        ↓
3 · PinoSource + WinstonSource + detectEarlyLoad + createSdk wiring
        ↓
4 · StdoutSource + integration test + sample-app demo
```

Success-criteria numbers refer to the spec's **Success Criteria** §. Criteria #1 (clean
build/typecheck) and #10 (no Phase 1/2/3 regressions) are cross-cutting acceptance criteria
baked into every issue, not separate tickets.
