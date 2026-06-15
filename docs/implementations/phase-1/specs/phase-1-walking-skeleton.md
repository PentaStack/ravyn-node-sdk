# Spec: Phase 1 — Walking Skeleton (collect → submit)

> Status: **DRAFT — awaiting human approval.** This is the Specify phase only. No Plan,
> Tasks, or implementation until this spec is approved. Companion to
> [`../ARCHITECTURE.md`](../ARCHITECTURE.md) (the contract) and
> [`../ROADMAP.md`](../ROADMAP.md) Phase 1 (the scope).

## Objective

Prove one log line travels end to end through the **real architectural seams** with thin
flesh — no throwaway prototype. A `console.log` in a sample app is captured, passed through
the pipeline seam, buffered, and POSTed to a local collector as the canonical wire
`Envelope`. Every later phase swaps a stub for the real thing; nothing built here is
discarded.

**User:** the SDK author (us), validating the skeleton walks. **Success looks like:** the
Phase 1 success criteria below all pass.

**In scope (ROADMAP Phase 1):** `init()` → `createSdk(config)` → module-level `Sdk`;
minimal `Dsn`; `ConsoleSource`; pass-through `Pipeline`; in-memory buffer + naive
`HttpExporter`; basic `try/catch` fault isolation; `sample-app/` + a throwaway local
collector.

**Explicitly out of scope (deferred):** retry / gzip / circuit breaker (Phase 2) · errors
(Phase 3) · Pino/Winston/Stdout sources + `BaseLogSource` (Phase 4) · request context &
framework integrations (Phase 5) · traces (6) · metrics (7) · PII redaction, `LevelFilter`,
`RateSampler`, full `resolveConfig`, TLS enforcement (Phase 8) · subpath exports & Noop
wiring (Phase 9).

## Tech Stack

- **Language:** TypeScript, `strict` mode. Zero-tolerance rules from
  [`../../CLAUDE.md`](../../CLAUDE.md) apply (no `any`/`as`, no comments, one thing per
  file, role-based names, SOLID, reuse via `Pick`/`Omit`/`Partial`).
- **Runtime:** Node 18+ (global `fetch`, `node:http`, `AsyncLocalStorage` available).
- **Build:** **tsup** — dual ESM + CJS + `.d.ts` (pulled forward from Phase 9 per decision).
- **Run:** **tsx** for the sample app and collector.
- **Test:** **Jest**.
- **Runtime dependencies:** none in Phase 1. Transport uses global `fetch`; the collector
  uses `node:http`. Pino/Winston/Express/OTel are future `peerDependencies`, not added now.

## Commands

```
Build:        npm run build          # tsup → dist/ (ESM + CJS + .d.ts)
Type-check:   npm run typecheck      # tsc --noEmit
Test:         npm test               # jest
Single test:  npx jest <path> -t "<test name>"
Dev app:      npm run dev            # tsx sample-app/index.ts
Collector:    npm run collector      # tsx sample-app/collector.ts (throwaway sink)
```

> No linter is specified by the docs yet — see Open Questions. `npm run typecheck` is the
> standing static gate until that is resolved.

## Project Structure

Files follow `ARCHITECTURE.md` §6, scoped to what Phase 1 ships. Each file is one thing.

```
src/
  index.ts                         # facade: init(), flush()
  sdk.ts                           # Sdk (is the Sink) + createSdk (composition root)
  config/
    options.ts                     # SdkOptions (what the user passes)
    config.ts                      # SdkConfig (resolved, frozen)
    resolve-config.ts              # resolveConfig(): minimal validate + freeze
    dsn.ts                         # Dsn value object: parse → { endpoint, publicKey }
  model/
    telemetry-event.ts             # TelemetryEvent + Kind union
    event-context.ts               # EventContext
    log-record.ts                  # LogRecord
    envelope.ts                    # Envelope (wire DTO)
    sdk-meta.ts                    # SdkMeta { name, version }
  capture/
    sink.ts                        # Sink (port)
    log-source.ts                  # LogSource (port)
    sources/console-source.ts      # ConsoleSource (wraps console.*)
  processing/
    processor.ts                   # Processor (port)
    pipeline.ts                    # Pipeline (pass-through: runs an empty Processor chain)
  delivery/
    exporter.ts                    # Exporter (port) + ExportResult
    http-exporter.ts               # naive POST of the buffered batch
    event-buffer.ts                # in-memory buffer (becomes EventQueue in Phase 2)

sample-app/
  index.ts                         # plain Node script: init() then console.log("hello")
  collector.ts                     # throwaway node:http server that echoes received bodies

tests/                             # mirrors src/; Phase 1 = the one integration test
  integration/log-line.test.ts     # logged line → Sdk → Pipeline → stub Exporter
```

> `BaseLogSource` is **not** introduced here (Phase 4). `ConsoleSource` implements
> `LogSource` directly. `EventQueue`/`Batcher`/`Compressor`/`RetryPolicy`/`CircuitBreaker`
> arrive in Phase 2; Phase 1 uses a plain `EventBuffer` behind the same delivery seam.

## Code Style

One real snippet beats prose. Port + DI'd implementation, strongly typed, no comments,
role-based names, collaborators injected (wired only in `createSdk`):

```ts
export interface Sink {
  emit(event: TelemetryEvent): void;
}

export interface Exporter {
  export(envelope: Envelope): Promise<ExportResult>;
}

export class ConsoleSource implements LogSource {
  readonly name: SourceName = 'console';

  constructor(
    private readonly sink: Sink,
    private readonly service: string,
    private readonly environment: string
  ) {}

  install(): void {
    const original = console.log.bind(console);
    console.log = (...parts: unknown[]): void => {
      this.sink.emit(this.toLogRecord(parts));
      original(...parts);
    };
  }
}
```

Conventions: no comment ever; `unknown` over `any`; no casts; frozen value objects
(`Object.freeze`) for `Dsn`/`SdkConfig`; the public facade is the only `export` most users
touch.

## Testing Strategy

- **Framework:** Jest. Tests in `tests/`, mirroring `src/`.
- **Phase 1 deliverable (ROADMAP "Done when"):** one **integration** test — a logged line
  flows `Sdk → pass-through Pipeline → stub Exporter` and arrives at the stub with the
  correct `Envelope` shape, using **no real network**.
- **Determinism:** no real timers, no real sockets. Time is the open Clock question below;
  whichever way it resolves, the test must not depend on wall-clock or live network.
- **Coverage:** 85% is the program-wide target (`ARCHITECTURE.md` §18). Phase 1 stands up
  the harness and the single integration test; it does not chase the number yet.
- **Contract suites** (`LogSource`, `Exporter`, `Integration`) begin when a port gets its
  second implementation (Phase 4+), not now.

## Boundaries

**Always:**

- Follow `ARCHITECTURE.md`; wire collaborators only in `createSdk`; inject via constructor.
- Strongly typed, no comments, one thing per file, role-based names.
- Wrap every host-reachable boundary (`init`, the patched `console.log`, `emit`, export)
  in `try/catch` so the SDK never throws into the host.
- Run `npm run typecheck` and `npm test` before any commit.

**Ask first:**

- Adding any dependency beyond the agreed set (typescript, tsup, tsx, jest, @types).
- Changing the wire `Envelope` shape (locked to §7 for Phase 1).
- Deviating from the §6 layout, or pulling a later-phase feature forward.
- Anything touching config schema or the DSN format.

**Never:**

- Commit secrets; log or echo the DSN / public key (not even in diagnostics).
- Throw into the host from SDK code.
- Add Phase 2+ machinery (retry, gzip, breaker, PII, extra sources, other signals) here.
- Reach for a global or `new` a collaborator outside `createSdk`.
- Use real network or real timers in tests.

## Success Criteria

1. `npm run build` emits ESM + CJS + `.d.ts` with **zero** type errors; `npm run typecheck`
   is clean.
2. With the collector running, `npm run dev` (sample app calling `console.log("hello")`)
   results in a POST to the collector whose body is a canonical `Envelope`:
   `{ sentAt, sdk: { name, version }, events: [ { kind: "log", timestamp, message: "hello",
context: { service, environment } } ] }`.
3. `await flush()` drains the in-memory buffer (POSTs the pending batch) **before** the
   promise resolves.
4. The integration test passes: a logged line reaches a **stub** `Exporter` with the correct
   `Envelope` shape, asserting no real network call occurred.
5. **No side effects on import:** importing the package patches nothing and opens nothing;
   `console.log` is untouched until `init()` is called (asserted).
6. **Fault isolation:** force the stub exporter (and the `emit` path) to throw; the host call
   still returns normally and the process does not crash.
7. `init()` is idempotent and a no-op when `enabled: false`.

## Open Questions

These need a human decision before/at approval — recommendations included.

1. **Folder convention conflict.** CLAUDE.md's zero-tolerance rule says
   "interfaces → `interfaces/`, types → `types/`, constants → `constants/`," but
   `ARCHITECTURE.md` §6 co-locates ports/types within their feature area
   (`capture/sink.ts`, `model/telemetry-event.ts`, …). These disagree.
   **Recommendation:** treat §6 (feature-colocation, one interface/type per file) as
   canonical and read the rule as "one thing per file," not "one global folder." Per
   CLAUDE.md, reconcile the docs first — update §6 _or_ the rule — then build to match.
2. **Clock in Phase 1?** Principle §3.6 ("no hidden time") is non-negotiable, but ROADMAP
   sequences the injectable `Clock` at Phase 2. Phase 1 must stamp `timestamp`.
   **Recommendation:** introduce the minimal `Clock` port + `SystemClock` now (one
   interface, one impl, one fake for tests). It is cheap, honors the principle, and removes
   a `Date.now()` we'd otherwise rip out in Phase 2. Needs your OK to deviate from ROADMAP
   sequencing.
3. **Linter.** No linter is specified anywhere in the docs. **Recommendation:** rely on
   `tsc --strict` for Phase 1; decide ESLint/Prettier separately (it's an "ask first" dep).
4. **Local collector & non-TLS.** Phase 1 POSTs to `http://localhost` (TLS enforcement is
   Phase 8). **Recommendation:** confirm a repo-local throwaway `node:http` collector over
   plain HTTP is acceptable for local dev now (it is, per §16's local-dev opt-in).
5. **`getLogger()` in the Phase 1 facade?** The demo is satisfied by `ConsoleSource`
   capturing `console.log`. **Recommendation:** ship only `init()` + `flush()` now; defer
   `getLogger()`/`captureException()`/`shutdown()` to the phases that need them (3/5).
6. **`service` stamping location.** With no `ContextEnricher` until Phase 5, who attaches
   `service`/`environment`? **Recommendation:** `ConsoleSource` builds the `LogRecord` with
   a minimal `context` from injected config; Phase 5's `ContextEnricher` then adds
   `traceId`/`spanId` (additive, no rework).

```

```
