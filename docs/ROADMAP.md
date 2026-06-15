# Pentastack Node.js SDK — Implementation Roadmap

> Build order for the SDK. Companion to [`ARCHITECTURE.md`](./ARCHITECTURE.md) — that
> doc says _what the code is_; this one says _what order we build it in_. Phases, not
> timings. Each phase is a vertical slice that runs.

---

## The strategy in one line

**Get a working end-to-end slice first (collect → submit), then thicken one concern per
phase around it.** No throwaway code — Phase 1 is the real architecture with thin flesh,
not a prototype we rewrite.

This is a _walking skeleton_: the smallest thing that walks the whole path — capture a log,
push it through the pipeline seam, submit it to the gateway — using the real `init()` /
`Sdk` / `LogSource` / `Pipeline` / `Exporter` shapes from the architecture, with everything
non-essential stubbed or skipped. Every later phase swaps a stub for the real thing or adds
a new branch; nothing built in Phase 1 gets thrown away.

```mermaid
graph LR
    subgraph P1["Phase 1 — walking skeleton"]
        A["console.log"] --> B["ConsoleSource"] --> C["Sdk / Sink"] --> D["Pipeline<br/>(pass-through)"] --> E["buffer"] --> F["HttpExporter<br/>(naive POST)"] --> G["Collector"]
    end
    P1 -.->|thicken delivery| R2["Phase 2"]
    R2 -.->|add signals & breadth| R3["Phases 3-7"]
    R3 -.->|harden & ship| R8["Phases 8-9"]
```

Read each phase as: **Goal · Ships · Done when · Skipped → add when.** "Done when" is the
demo that proves the slice works — that is the definition of done.

---

## Phase overview

| #   | Phase                               | You can demo…                                                       | Signals live       |
| --- | ----------------------------------- | ------------------------------------------------------------------- | ------------------ |
| 1   | **Walking skeleton**                | `console.log` in a sample app appears at a local collector          | logs (console)     |
| 2   | **Reliable delivery**               | logs survive a flaky/down gateway; nothing lost on Ctrl-C           | logs               |
| 3   | **Errors**                          | an uncaught exception arrives with a structured stack trace         | logs, errors       |
| 4   | **Full log capture**                | Pino, Winston, and a home-rolled logger are all captured            | logs (all), errors |
| 5   | **Context + frameworks**            | every log/error carries the `traceId` of the request that caused it | + request context  |
| 6   | **Traces**                          | a request shows a span tree (http → handler → pg/redis)             | + traces           |
| 7   | **Metrics**                         | event-loop lag / CPU / memory plotted over time                     | all four           |
| 8   | **Processing & security hardening** | secrets are redacted before they leave the process                  | all four           |
| 9   | **Packaging & release**             | `npm i @pentastack/sdk` in a fresh ESM _and_ CJS app                | all four           |

By **end of Phase 1** there is a working SDK. By **end of Phase 3** it is genuinely useful
(reliable logs + crash reporting). Phases 4-7 add breadth; 8-9 make it safe and shippable.

---

## Phase 1 — Walking skeleton (collect → submit)

**Goal:** one log, end to end, through the real seams. This is the working version.

**Ships:**

- `init(options)` → `createSdk(config)` composition root → a module-level `Sdk` instance.
- `Dsn` — minimal parse (`endpoint`, `publicKey`); enough to know where to POST.
- `ConsoleSource` — wraps `console.*`, builds a `LogRecord`, pushes into the `Sdk` (`Sink`).
- `Pipeline` — exists as the seam but is **pass-through** (stamps `timestamp`, `service`).
- In-memory buffer + `HttpExporter` — naive: POST the buffered batch on a timer and on
  `flush()`. No retry, no gzip, no breaker yet.
- A `try/catch` at the `emit` and export boundaries so the SDK **cannot throw into the host**
  (the systematic version lands in Phase 2).
- A `sample-app/` (plain Express or a script) + a throwaway local collector to POST to.

**Done when:** `console.log("hello")` in the sample app shows up at the collector, and
`await flush()` drains the buffer. One integration test asserts a logged line reaches a stub
exporter.

**Skipped → add when:** retry/gzip/circuit-breaker → Phase 2 · other log libraries → Phase 4 ·
errors/traces/metrics → Phases 3/6/7 · PII redaction → Phase 8 (⚠ see [Security gate](#security-gate)).

---

## Phase 2 — Reliable delivery

**Goal:** turn the naive sender into the real `Dispatcher` so data survives bad networks and
shutdowns. Logs are still the only signal — we harden the path before widening it.

**Ships:**

- `EventQueue` — bounded FIFO; on overflow drop **oldest** + increment a dropped counter
  (visible, never silent).
- `Batcher` — flush on `maxBatchSize` **or** `flushIntervalMs`, whichever first.
- `Compressor` — gzip the batch.
- `RetryPolicy` — exponential backoff **with jitter**; pure function of attempt + injected randomness.
- `CircuitBreaker` — `closed → open → half-open`; stops hammering a down gateway.
- `Dispatcher` — orchestrates queue → batch → gzip → breaker/retry → exporter.
- Graceful shutdown: flush on `SIGTERM`/`SIGINT`.
- Cross-cutting foundation: `guard()` everywhere host code reaches, `Diagnostics`
  (debug-gated, writes to original stderr), injectable `Clock`.

**Done when:** logs keep flowing after the collector is killed and restarted; killing the app
mid-batch loses nothing it had time to flush. Unit tests for `RetryPolicy`, `CircuitBreaker`,
`EventQueue` run on a fake `Clock` (no real timers).

**Skipped → add when:** disk-backed queue → only if restart-durability is ever required
(designed for; `EventQueue` is an interface).

---

## Phase 3 — Errors

**Goal:** capture crashes — the highest-value signal — riding on the now-reliable delivery so
a fatal error is never lost.

**Ships:**

- `ErrorEvent` model with **structured** `stack: StackFrame[]` (so the platform's
  static-analysis step maps file+line → symbol without reparsing strings).
- `GlobalErrorHooks` — `uncaughtException` (emit → **flush** → `exit(1)`),
  `unhandledRejection` (non-fatal emit).

**Done when:** `throw new Error("boom")` with no try/catch arrives at the collector _before_
the process exits, with parsed frames. Test: simulate `uncaughtException`, assert emit-then-flush
ordering.

**Skipped → add when:** framework-level error capture (Express/Nest handlers) → Phase 5.

---

## Phase 4 — Full log capture (hybrid)

**Goal:** capture every logger, not just `console`. Completes the logs signal.

**Ships:**

- `BaseLogSource` — Template Method base owning install/dispose + the "already installed?" guard.
- `PinoSource`, `WinstonSource` — structured adapters (keep fields).
- `StdoutSource` — byte-level fallback patching **both** write paths (`process.stdout.write`
  and `fs.write`/`fs.writeSync`) + the worker-thread handling, as the catch-all.
- Load-order guard: `init()` inspects `require.cache` for already-loaded known loggers and
  warns loudly (a logger built before the patch may have cached the original `stdout.write`).

**Done when:** a sample app logging via Pino, Winston, _and_ a hand-rolled `process.stdout.write`
all arrive captured. Contract test suite for `LogSource` runs against all four implementations.

**Skipped → add when:** more adapters (bunyan, log4js) → on demand; the port makes them additive.

---

## Phase 5 — Request context + framework integrations

**Goal:** correlate every log and error to the request that caused it.

**Ships:**

- OTel Context API wiring (shared `AsyncLocalStorage`-backed context for all signals).
- `ContextAccessor` — reads the active span context.
- `ContextEnricher` (first real `Processor`) — stamps `traceId`/`spanId` + service/release/env.
- `ExpressIntegration`, `NestIntegration` — open request context (first in chain) + capture
  framework errors (last in chain).
- Subpath exports `@pentastack/sdk/express`, `@pentastack/sdk/nestjs` (peerDependencies).

**Done when:** a request that logs a line and then throws produces a log and an error sharing
the same `traceId`. E2E test on a real Express request.

**Skipped → add when:** more frameworks (Fastify, Koa) → on demand behind the `Integration` port.

---

## Phase 6 — Traces

**Goal:** distributed tracing, reusing the existing context and Dispatcher.

**Ships:**

- `TracingBridge` — OTel `TracerProvider`, resource attributes, head sampler (configurable ratio).
- `OtelSpanExporter` — adapts OTel spans into the **shared** `Dispatcher` (the one place OTel
  meets our custom core).
- OTel auto-instrumentation (`http`, `express`, `pg`, `redis`, …).

**Done when:** one request shows a span tree (http → handler → db) at the collector, sharing the
log/error `traceId`.

**Skipped → add when:** tail sampling → later, server-side decision.

---

## Phase 7 — Metrics

**Goal:** the fourth signal; the most independent, so last of the signal phases.

**Ships:**

- `MetricsBridge` — OTel `MeterProvider` + `PeriodicReader`.
- `RuntimeMetrics` — gauge callbacks for event-loop lag, CPU, memory.
- `OtelMetricExporter` — adapts metrics into the shared `Dispatcher`.

**Done when:** event-loop lag / CPU / memory appear as periodic series at the collector. All
four signals now flow through one queue, one retry policy, one breaker, one endpoint.

**Skipped → add when:** custom user-defined metrics API → on demand.

---

## Phase 8 — Processing & security hardening

**Goal:** make the data safe and the config complete. ⚠ See the [Security gate](#security-gate).

**Ships:**

- `PiiRedactor` — masks configured fields + default patterns (auth headers, `password`/`token`),
  positioned **before** the queue so nothing unredacted is ever buffered or sent.
- `LevelFilter`, `RateSampler` — cut volume early.
- `resolveConfig()` — full precedence (defaults ⊕ env ⊕ options), validation, frozen `SdkConfig`.
- `Dsn` completed; TLS enforced (non-TLS endpoints rejected unless local-dev opt-in).
- `Diagnostics` secret-scrubbing; DSN never logged.

**Done when:** a log containing `password`/`Authorization` arrives redacted; invalid config throws
at `init()` (not at runtime). Unit tests for `PiiRedactor` and `resolveConfig`.

**Skipped → add when:** field-level encryption / custom redaction hooks → on demand.

---

## Phase 9 — Packaging & release

**Goal:** a real, installable package.

**Ships:**

- Dual **ESM + CJS** build (tsup), `exports` map, `.d.ts`, `peerDependencies` declared.
- `NoopLogger` / `NoopExporter` for `enabled: false` (no `if` branches at call sites).
- README + per-framework usage; version + publish.

**Done when:** a fresh ESM app and a fresh CJS app both `import`/`require` the package and ship
telemetry with no extra wiring.

**Skipped → add when:** automated release/CI → fold in once the publish flow is proven by hand.

---

## Cross-cutting (not phases)

**Testing rides along.** Each phase leaves exactly the runnable check named in its "Done when"
— no separate test phase. Port **contract suites** (`LogSource`, `Exporter`, `Integration`)
appear the moment the port gets a second implementation, and every later implementation runs the
same suite for free. Determinism comes from the injected `Clock` + fake randomness (Phase 2 onward).

**Fault isolation from Phase 1.** "The SDK never throws into the host" is not a hardening item —
it ships in the walking skeleton (basic try/catch) and becomes systematic `guard()` in Phase 2.
It is never deferred.

### Security gate

PII redaction (Phase 8) and TLS enforcement are **sequenced late but gated**: they are
prerequisites before the SDK points at **any real or production traffic**. Phases 1-7 are safe
only against **synthetic / local** data. If real user data will flow before Phase 8, pull
`PiiRedactor` + TLS enforcement forward — security is sequenced, never skipped.

---

## Why this order

- **Delivery (2) before more capture (3-7):** a reliable pipe is worth more than more things
  pouring into a leaky one — especially for fatal errors, which must flush before exit.
- **Errors (3) before extra log adapters (4):** console + crash reporting is a more useful MVP
  than pino/winston support without crash capture.
- **Context (5) before traces (6):** traces and per-request log/error correlation share one
  context mechanism; stand it up once.
- **Metrics (7) last of the signals:** most independent, least coupled to the request path.
- **Hardening (8) and packaging (9) last:** they polish a system that already works end to end,
  behind the security gate above.

---

_Companion to [`ARCHITECTURE.md`](./ARCHITECTURE.md). Update both together when the plan changes._
