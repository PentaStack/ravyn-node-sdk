# Issue 1 — Walking skeleton: logged line → stub `Exporter`, no network

**Type:** AFK · **Slice of** `docs/specs/phase-1-walking-skeleton.md`

## What to build

The complete in-memory walking skeleton through every real architectural seam, with thin flesh
and nothing thrown away later. A `console.log` is captured by `ConsoleSource`, emitted into the
`Sdk` (which **is** the `Sink`), run through a pass-through `Pipeline` (an empty `Processor`
chain), buffered in `EventBuffer`, and handed to a **stub** `Exporter`. Nothing runs until
`init()`; all collaborators are constructed and wired **only** in `createSdk`, injected via
constructors.

This issue also stands up the toolchain so the package builds dual ESM + CJS + `.d.ts` and
type-checks clean, and lands the single Phase 1 integration test.

Components instantiated here (each one thing per file, role-based names, per `ARCHITECTURE.md`
§6): the `model/` DTOs (`TelemetryEvent` + `Kind` union, `EventContext`, `LogRecord`,
`Envelope`, `SdkMeta`); the ports (`Sink`, `LogSource`, `Processor`, `Exporter` +
`ExportResult`); config (`SdkOptions`, `SdkConfig`, `resolveConfig` doing minimal validate +
freeze, `Dsn` parsing to a frozen `{ endpoint, publicKey }`); a minimal `Clock` port with
`SystemClock` and a `FakeClock` for tests; `ConsoleSource` (stamps `context.service` /
`context.environment` from injected config); the pass-through `Pipeline`; `EventBuffer`; the
`Sdk`; `createSdk` (the composition root); and the `index` facade exposing `init()`.

The canonical wire shape (locked, `ARCHITECTURE.md` §7 / spec §Success):

```ts
Envelope = {
  sentAt,
  sdk: { name, version },
  events: [
    { kind: 'log', timestamp, message, context: { service, environment } },
  ],
};
```

`timestamp` is stamped via the injected `Clock`; `flush()`, real HTTP, and the sample app are
**not** in this issue (Issues 2–3).

## Acceptance criteria

- [ ] `npm run build` emits ESM + CJS + `.d.ts` with **zero** type errors; `npm run typecheck` is clean (spec criterion #1).
- [ ] Integration test: a `console.log` line flows `Sdk → pass-through Pipeline → stub Exporter` and arrives at the stub as the canonical `Envelope` shape above (spec criterion #4).
- [ ] The test asserts **no real network call** occurred (stub `Exporter`, `fetch` not invoked).
- [ ] `timestamp` comes from the injected `Clock`; the test uses `FakeClock` — no wall-clock, no real timers.
- [ ] Every collaborator is constructed and wired **only** in `createSdk` and injected via constructor; no globals, no `new` in business logic.
- [ ] `Dsn` and `SdkConfig` are frozen value objects (`Object.freeze`).
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file, role-based names.

## Blocked by

- None — can start immediately.
