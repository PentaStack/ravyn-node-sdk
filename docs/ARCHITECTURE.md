# Pentastack Node.js SDK — Architecture & Code Design

> The canonical reference for how this SDK is structured, the patterns it uses, and
> the principles every contribution must uphold. If code and this document disagree,
> one of them is a bug. Keep them in sync.

---

## Table of contents

1. [What this SDK is](#1-what-this-sdk-is)
2. [Locked decisions](#2-locked-decisions)
3. [Design principles (non-negotiable)](#3-design-principles-non-negotiable)
4. [Naming convention](#4-naming-convention)
5. [Layered architecture](#5-layered-architecture)
6. [Package layout](#6-package-layout)
7. [The domain model](#7-the-domain-model)
8. [Core object graph](#8-core-object-graph)
9. [Capture layer](#9-capture-layer)
10. [Processing layer](#10-processing-layer)
11. [Delivery layer](#11-delivery-layer)
12. [OpenTelemetry integration (traces & metrics)](#12-opentelemetry-integration-traces--metrics)
13. [Composition root & lifecycle](#13-composition-root--lifecycle)
14. [End-to-end flows](#14-end-to-end-flows)
15. [Configuration](#15-configuration)
16. [Security & privacy](#16-security--privacy)
17. [Fault isolation: the SDK must never crash the host](#17-fault-isolation-the-sdk-must-never-crash-the-host)
18. [Testing strategy](#18-testing-strategy)
19. [Pattern → class map](#19-pattern--class-map)

---

## 1. What this SDK is

A TypeScript SDK that instruments a Node.js application and ships four telemetry
signals — **logs, errors, traces, metrics** — to the Pentastack ingestion gateway,
where the platform's pre-RAG pipeline and AI analyzer consume them.

The SDK has one job and a strict contract around it:

- **Capture** everything of interest with near-zero changes to host code.
- **Enrich, redact, and shape** it into the platform's wire envelope.
- **Deliver** it reliably without ever losing data carelessly — and **without ever
  crashing the host application**.

Everything in this document serves those three verbs: _capture → process → deliver_.

---

## 2. Locked decisions

| Decision               | Choice                                                                                                         | Rationale                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Scope**              | Logs + Errors + Traces + Metrics                                                                               | Full signal coverage the platform expects.                                                      |
| **Log capture**        | Hybrid: structured adapters (Pino, Winston, Console) + a `StdoutSource` byte-level fallback                    | Structured adapters keep fields; the fallback guarantees nothing escapes.                       |
| **Foundation**         | **Custom** core for logs / errors / transport. **OpenTelemetry** for traces, metrics, and context propagation. | We own our differentiator; we don't reinvent the W3C trace-context standard.                    |
| **Language / modules** | TypeScript, dual **ESM + CJS**                                                                                 | Consumers use both; a CJS entry is required for some worker shims.                              |
| **Packaging**          | Single package `@pentastack/sdk`, **subpath exports**, strict internal layering                                | Clean boundaries without monorepo ceremony; framework code loads only when imported.            |
| **Init model**         | Explicit `init()` only, with a **load-order guard**                                                            | Simplest mental model; the guard turns the "logger imported first" footgun into a loud warning. |
| **Transport**          | In-memory bounded queue → batch → gzip → retry (backoff + jitter) → circuit breaker → flush on shutdown        | Robust without the complexity of an on-disk queue (designed so a disk queue can drop in later). |
| **Extensibility**      | Internal SPI — clean interfaces, no third-party stability promise in v1                                        | Full freedom to refine contracts; patterns stay intact.                                         |
| **Self-protection**    | Fail-silent at runtime; debug-gated diagnostics                                                                | An observability tool that breaks the app is worse than no tool.                                |

---

## 3. Design principles (non-negotiable)

These are the rules a reviewer rejects a PR for violating.

1. **The SDK never throws into the host.** Every boundary the host can reach is wrapped
   so an SDK fault degrades the SDK, never the application. See [§17](#17-fault-isolation-the-sdk-must-never-crash-the-host).
2. **Importing the package has no side effects.** Nothing starts until `init()` is called.
   No global patched, no handler registered, no socket opened at import time.
3. **Dependency injection everywhere.** Business logic never calls `new` on a collaborator
   or reaches for a global. Collaborators arrive through the constructor. The only place
   wiring happens is the composition root (`createSdk`).
4. **Program to interfaces (ports), not implementations.** Each pluggable role is an
   interface; concrete classes are interchangeable behind it.
5. **Single Responsibility, small surface.** One class, one reason to change. If a class
   needs the word "and" to describe it, split it.
6. **Immutability at rest.** Resolved config and all value objects are frozen. Telemetry
   events are treated as immutable as they flow through the pipeline (a processor returns
   a new object, it does not mutate in place).
7. **No hidden time or randomness.** Time comes from an injected `Clock`; backoff jitter
   from an injected randomness source. This is what makes the delivery layer testable.
8. **Fail closed on config, fail open on runtime.** Bad configuration throws _at `init()`_
   (developer-facing, loud). A runtime hiccup never propagates — it is swallowed and
   counted (operator-facing, quiet).

---

## 4. Naming convention

**Descriptive, role-based names — never pattern-suffixed.**

We use design patterns heavily, but the pattern is an implementation fact, not part of
the public vocabulary. A name describes _what the thing is in the domain_, not _which GoF
pattern it happens to be_.

| Don't                     | Do                             | Why                                |
| ------------------------- | ------------------------------ | ---------------------------------- |
| `LogCaptureStrategy`      | `LogSource`                    | It's a source of logs.             |
| `PinoLogAdapter`          | `PinoSource`                   | It's the Pino source.              |
| `ExporterFactory`         | `createExporter` (function)    | A function that makes an exporter. |
| `RetryStrategy`           | `RetryPolicy`                  | A policy for retrying.             |
| `TelemetryProcessorChain` | `Pipeline`                     | It's the pipeline.                 |
| `SdkBuilder`              | `createSdk` (composition root) | It builds the SDK; say so plainly. |

The [pattern → class map](#19-pattern--class-map) at the end records which pattern each
class realizes, so the design intent is never lost — it just lives in the docs, not in
the type names.

---

## 5. Layered architecture

The SDK is a **layered architecture with a ports-and-adapters core**. Telemetry flows
strictly downward. Each layer depends only on the layer beneath it and on the foundation;
it never reaches up.

```mermaid
graph TD
    subgraph PUBLIC["Public API"]
        A["init() · getLogger() · captureException() · flush() · shutdown()"]
    end

    subgraph CAPTURE["Capture layer"]
        B1["LogSource<br/>Console · Pino · Winston · Stdout"]
        B2["GlobalErrorHooks<br/>uncaughtException · unhandledRejection"]
        B3["Integration<br/>Express · NestJS"]
        B4["TracingBridge · MetricsBridge<br/>(OpenTelemetry)"]
    end

    subgraph PROCESS["Processing layer"]
        C["Pipeline<br/>ContextEnricher → PiiRedactor → LevelFilter → RateSampler"]
    end

    subgraph DELIVERY["Delivery layer"]
        D["Dispatcher<br/>EventQueue → Batcher → Compressor → RetryPolicy + CircuitBreaker → Exporter"]
    end

    subgraph FOUNDATION["Foundation"]
        F["Config · Dsn · Registry · ContextAccessor · Diagnostics · Clock · Lifecycle · guard()"]
    end

    PUBLIC --> CAPTURE --> PROCESS --> DELIVERY --> EXT["Ingestion Gateway"]
    FOUNDATION -.-> PUBLIC
    FOUNDATION -.-> CAPTURE
    FOUNDATION -.-> PROCESS
    FOUNDATION -.-> DELIVERY
```

**Why ports-and-adapters inside the layers:** the _core_ (domain model + pipeline +
delivery orchestration) knows nothing about Pino, Express, HTTP, or OTel. Those are
**adapters** plugged into **ports** (`LogSource`, `Integration`, `Exporter`). You can
swap the HTTP exporter for a console one, or add a Bunyan source, without touching the core.

---

## 6. Package layout

Single package, subpath exports. Framework code lives behind its own entry point so an
Express-only app never loads NestJS code, and vice-versa. Third-party loggers and
frameworks are **`peerDependencies`** (optional) — never hard dependencies.

```
@pentastack/sdk
├── package.json            # exports map: ".", "./express", "./nestjs"
├── tsup.config.ts          # dual ESM + CJS build
└── src
    ├── index.ts            # PUBLIC FACADE — the only thing most users import
    ├── sdk.ts              # Sdk (assembled client) + createSdk (composition root)
    │
    ├── config/
    │   ├── options.ts          # SdkOptions  (what the user passes)
    │   ├── config.ts           # SdkConfig   (resolved, frozen)
    │   ├── resolve-config.ts   # resolveConfig(): defaults ⊕ env ⊕ options + validation
    │   └── dsn.ts              # Dsn (value object: parse → { endpoint, publicKey })
    │
    ├── model/
    │   ├── telemetry-event.ts  # TelemetryEvent base + kind union
    │   ├── log-record.ts       # LogRecord
    │   ├── error-event.ts      # ErrorEvent
    │   └── envelope.ts         # Envelope (the wire DTO)
    │
    ├── capture/
    │   ├── sink.ts             # Sink (port: where sources push events)
    │   ├── log-source.ts       # LogSource (port) + BaseLogSource (template)
    │   ├── sources/
    │   │   ├── console-source.ts
    │   │   ├── pino-source.ts
    │   │   ├── winston-source.ts
    │   │   └── stdout-source.ts   # byte-level fallback (+ worker-thread handling)
    │   └── errors/
    │       └── global-error-hooks.ts
    │
    ├── processing/
    │   ├── processor.ts        # Processor (port)
    │   ├── pipeline.ts         # Pipeline (runs the chain)
    │   ├── context-enricher.ts # stamps traceId/spanId, service, release, env
    │   ├── pii-redactor.ts
    │   ├── level-filter.ts
    │   └── rate-sampler.ts
    │
    ├── delivery/
    │   ├── exporter.ts         # Exporter (port)
    │   ├── http-exporter.ts
    │   ├── console-exporter.ts
    │   ├── noop-exporter.ts    # Null Object
    │   ├── event-queue.ts      # bounded FIFO, drop-oldest + dropped counter
    │   ├── batcher.ts
    │   ├── compressor.ts       # gzip
    │   ├── retry-policy.ts     # backoff + jitter
    │   ├── circuit-breaker.ts
    │   └── dispatcher.ts       # orchestrates queue → batch → retry/breaker → exporter
    │
    ├── tracing/
    │   ├── tracing-bridge.ts   # configures OTel tracer provider + sampler
    │   ├── context-accessor.ts # reads active span context (for log enrichment)
    │   └── otel-span-exporter.ts   # adapts OTel spans into our Dispatcher
    │
    ├── metrics/
    │   ├── metrics-bridge.ts   # OTel meter provider + periodic reader
    │   ├── runtime-metrics.ts  # event-loop lag, CPU, memory
    │   └── otel-metric-exporter.ts # adapts OTel metrics into our Dispatcher
    │
    ├── integrations/
    │   ├── integration.ts      # Integration (port)
    │   ├── express/
    │   │   ├── index.ts            # subpath: @pentastack/sdk/express
    │   │   └── express-integration.ts
    │   └── nestjs/
    │       ├── index.ts            # subpath: @pentastack/sdk/nestjs
    │       ├── pentastack.module.ts
    │       └── nest-integration.ts
    │
    └── foundation/
        ├── registry.ts        # holds sources, integrations, processors, exporter
        ├── logger.ts          # Logger + NoopLogger (Null Object)
        ├── diagnostics.ts     # internal debug log → original stderr, never re-captured
        ├── clock.ts           # injectable time
        ├── lifecycle.ts       # shutdown orchestration (SIGTERM/SIGINT → flush)
        └── guard.ts           # fault-isolation wrapper
```

---

## 7. The domain model

Pure data. No behavior beyond construction and freezing. These are the objects that flow
through the pipeline. Logs and errors are _ours_; spans and metrics are produced by OTel
and only meet our pipeline at the delivery boundary (see [§12](#12-opentelemetry-integration-traces--metrics)).

```mermaid
classDiagram
    class TelemetryEvent {
        <<interface>>
        +kind: Kind
        +timestamp: number
        +context: EventContext
    }
    class EventContext {
        +traceId?: string
        +spanId?: string
        +service: string
        +environment: string
        +release?: string
        +request?: RequestContext
    }
    class LogRecord {
        +kind: Kind
        +level: LogLevel
        +message: string
        +attributes: Attributes
        +source: SourceName
    }
    class ErrorEvent {
        +kind: Kind
        +level: LogLevel
        +name: string
        +message: string
        +stack: StackFrame[]
        +fatal: boolean
    }
    class Envelope {
        +sentAt: number
        +sdk: SdkMeta
        +events: TelemetryEvent[]
    }
    TelemetryEvent <|.. LogRecord
    TelemetryEvent <|.. ErrorEvent
    TelemetryEvent --> EventContext
    Envelope --> TelemetryEvent
```

`Envelope` is the only shape that crosses the wire. The structured `stack: StackFrame[]`
on `ErrorEvent` exists specifically so the platform's static-analysis step can map
`file + line` to a symbol without reparsing strings.

---

## 8. Core object graph

The interfaces (ports) and their default implementations. This is the backbone — learn
this diagram and the rest follows.

```mermaid
classDiagram
    direction LR

    class Sdk {
        -config: SdkConfig
        -registry: Registry
        -pipeline: Pipeline
        -dispatcher: Dispatcher
        +emit(event) void
        +flush(timeout) Promise~boolean~
        +shutdown() Promise~void~
    }

    class Sink {
        <<interface>>
        +emit(event: TelemetryEvent) void
    }

    class LogSource {
        <<interface>>
        +name: string
        +install(sink: Sink) void
        +dispose() void
    }
    class Integration {
        <<interface>>
        +name: string
        +setup(sdk: Sdk) void
        +teardown() void
    }
    class Processor {
        <<interface>>
        +process(event) TelemetryEvent
    }
    class Exporter {
        <<interface>>
        +export(envelope) Promise~ExportResult~
    }

    class BaseLogSource
    class ConsoleSource
    class PinoSource
    class WinstonSource
    class StdoutSource

    class Pipeline
    class ContextEnricher
    class PiiRedactor
    class LevelFilter
    class RateSampler

    class Dispatcher
    class HttpExporter
    class NoopExporter

    Sdk ..|> Sink : implements
    Sdk --> Pipeline
    Sdk --> Dispatcher
    Sdk --> Registry

    LogSource <|.. BaseLogSource
    BaseLogSource <|-- ConsoleSource
    BaseLogSource <|-- PinoSource
    BaseLogSource <|-- WinstonSource
    BaseLogSource <|-- StdoutSource

    Processor <|.. ContextEnricher
    Processor <|.. PiiRedactor
    Processor <|.. LevelFilter
    Processor <|.. RateSampler
    Pipeline o-- Processor : ordered chain

    Exporter <|.. HttpExporter
    Exporter <|.. NoopExporter
    Dispatcher --> Exporter
```

`Sdk` _is_ the `Sink` — sources push events straight into it, and it runs them through
`pipeline` then hands survivors to `dispatcher`. That single seam keeps capture totally
decoupled from delivery.

---

## 9. Capture layer

Capture is the set of **inbound adapters**. Every source converts something messy (a Pino
JSON line, a raw stdout buffer, an Express error) into a clean `LogRecord` / `ErrorEvent`
and pushes it into the `Sink`.

### Log sources — Strategy behind one port, selected at runtime

```mermaid
graph LR
    subgraph sources["Registered LogSources"]
        CS["ConsoleSource<br/>wraps console.*"]
        PS["PinoSource<br/>Pino transport / destination"]
        WS["WinstonSource<br/>Winston transport"]
        SS["StdoutSource<br/>byte-patch fallback"]
    end
    CS --> SINK["Sink.emit(event)"]
    PS --> SINK
    WS --> SINK
    SS --> SINK
    SINK --> PIPE["Pipeline"]
```

- **`LogSource` is the port** (named for what it is — a source — not `…Strategy`).
- **`BaseLogSource`** is a Template Method base: it owns the common `install`/`dispose`
  bookkeeping and the "are we already installed?" guard; subclasses implement only the
  library-specific hook.
- **Structured-first, fallback-last.** If Pino/Winston are present, their adapters capture
  _structured_ fields. `StdoutSource` (the byte-level patch from the research doc) patches
  **both** write paths — `process.stdout.write` (Path 1) and `fs.write`/`fs.writeSync`
  against the stdout fd (Path 2, the path Pino's `sonic-boom` uses) — so a home-rolled or
  unwired logger still can't escape. A captured line is **routed by shape**: a Pino NDJSON
  line (numeric `level` + `msg`) becomes a structured `source:'pino'` record (reusing
  `toPinoLogRecord`); a Winston-shaped line (`message` + string `level`) is **dropped**
  (owned by `WinstonSource`, avoiding double-capture); anything else is a plain
  `source:'stdout'` text record. Because patching `process.stdout.write` trips Pino's
  `hasBeenTampered` check, a `pino()` built **after** `init()` routes its default output
  through Path 1 — Path 2 is the net for loggers constructed **before** `init()` (whose
  `sonic-boom` already bound the raw fd) and any direct `fs.writeSync(1, …)` writer.
- **Ceiling — worker-thread transports.** A Pino `transport:{target}` runs in a
  `worker_thread` with its own `fs`/`process.stdout`, so neither main-thread patch sees it.
  Escape hatches: pass the formatter as a main-thread stream (`pino({}, pretty())`) or the
  explicit `sdk.getPinoDestination()`. An in-worker preload (`execArgv: ['--require', …]`)
  that closes this is a tracked follow-up, not yet shipped.
- **Load-order guard.** `init()` inspects `require.cache` for already-loaded known loggers
  and, if found, emits a loud `Diagnostics` warning — because a logger constructed before
  the patch may have cached the original `stdout.write`.
- **`WriteGuard` — source coordination.** `ConsoleSource` and `StdoutSource` share a single
  `WriteGuard` instance (injected by `createSdk`) to prevent double-capture: `ConsoleSource`
  sets the guard's `active` flag in a `try/finally` around its passthrough write;
  `StdoutSource` skips capture while the flag is set. This seals the loophole where
  `console.log('x')` would otherwise emit once as `source:'console'` and again as
  `source:'stdout'` (because `console.log` writes through `process.stdout.write` internally).

### Error capture

`GlobalErrorHooks` registers `process.on('uncaughtException')` (fatal → emit, flush,
then exit) and `process.on('unhandledRejection')` (non-fatal). Framework-level errors are
captured by the relevant `Integration`, not here.

### Integrations — framework adapters

`Integration` is the port for framework wiring. Each integration is responsible for two
things: establishing **request context** (so logs/errors carry `traceId` + request info)
and **capturing framework errors**.

```mermaid
graph TD
    REQ["Incoming HTTP request"] --> MW["ExpressIntegration middleware<br/>(first in chain)"]
    MW --> CTX["open OTel context<br/>{ traceId, method, url, userId }"]
    CTX --> APP["...application handlers..."]
    APP --> ERR["ExpressIntegration error handler<br/>(last in chain)"]
    ERR --> EMIT["Sdk.emit(ErrorEvent)"]
    ERR --> NEXT["next(err) → host's own handler"]
```

Context is held in OTel's Context API (which uses `AsyncLocalStorage` underneath) so a
single active context is shared by logs, errors, traces, and metrics alike — the prototype's
hand-rolled `AsyncLocalStorage` becomes one well-supported mechanism.

---

## 10. Processing layer

A **Chain of Responsibility**. The `Pipeline` runs an ordered list of `Processor`s. Each
returns a (possibly new) event, or `null` to drop it. Order matters and is fixed by the
composition root:

```mermaid
graph LR
    IN["TelemetryEvent"] --> E["ContextEnricher<br/>+ traceId, service, release, env"]
    E --> R["PiiRedactor<br/>mask configured fields/patterns"]
    R --> F["LevelFilter<br/>drop below minLevel"]
    F --> S["RateSampler<br/>probabilistic drop (optional)"]
    S --> OUT["survivor → Dispatcher"]
    F -. null .-> X["dropped"]
    S -. null .-> X
```

- **`ContextEnricher`** reads the active span via `ContextAccessor` and stamps
  `traceId`/`spanId` plus static resource metadata. This is what correlates a log line to
  its trace.
- **`PiiRedactor`** runs _before_ anything leaves the process — redaction is never deferred
  to the server. Default patterns (auth headers, `password`/`token`-like keys) plus
  user-configured fields.
- **`LevelFilter`** / **`RateSampler`** cut volume early so we don't pay to queue, compress,
  and ship data we'd discard.

Each `Processor` is independently unit-testable: feed an event, assert the output. The
pipeline itself only knows the `Processor` interface, so adding one is a one-line
registration in the composition root.

---

## 11. Delivery layer

The `Dispatcher` orchestrates reliable, non-blocking delivery. It is the most defensive
part of the SDK: it must absorb bursts, survive an unreachable gateway, and never block
the event loop or lose data silently.

```mermaid
graph TD
    IN["survivor events"] --> Q["EventQueue<br/>bounded · drop-oldest · counts drops"]
    Q --> B["Batcher<br/>flush on size OR interval"]
    B --> C["Compressor<br/>gzip"]
    C --> BRK{"CircuitBreaker<br/>closed?"}
    BRK -- open --> HOLD["hold / fast-fail<br/>re-queue or drop per policy"]
    BRK -- closed/half --> EXP["HttpExporter.export()"]
    EXP -- success --> OK["done · breaker resets"]
    EXP -- failure --> RP["RetryPolicy<br/>backoff + jitter"]
    RP -- retries left --> BRK
    RP -- exhausted --> TRIP["breaker records failure"]
```

Collaborators, each one class with one job:

| Class            | Responsibility                                                                                                       | Pattern (role)           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `EventQueue`     | Bounded FIFO buffer. On overflow drops **oldest** and increments a dropped-count metric (visible, never silent).     | Bounded buffer           |
| `Batcher`        | Accumulates events, flushes on `maxBatchSize` **or** `flushIntervalMs`, whichever first.                             | —                        |
| `Compressor`     | gzip the batch payload.                                                                                              | —                        |
| `RetryPolicy`    | Decides delay for attempt _n_ — exponential backoff **with jitter**. Pure function of attempt + injected randomness. | Policy / Strategy (role) |
| `CircuitBreaker` | `closed → open → half-open`. Stops hammering a downed gateway; probes for recovery.                                  | Circuit Breaker          |
| `Exporter`       | Sends one envelope. `HttpExporter` (prod), `ConsoleExporter` (debug), `NoopExporter` (disabled).                     | Adapter / Null Object    |

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failures ≥ threshold
    Open --> HalfOpen: cooldown elapsed
    HalfOpen --> Closed: probe succeeds
    HalfOpen --> Open: probe fails
```

The whole chain is async and back-pressured: if the gateway is slow, the queue fills,
drop-oldest kicks in, and the host app keeps running at full speed. **Delivery problems
are the SDK's problem, never the application's.**

On shutdown, `Dispatcher.flush()` drains the queue within a bounded timeout.

> **Designed-for extension:** `EventQueue` is an interface with one in-memory
> implementation today. A disk-backed queue (survives restarts) can be added later as a
> second implementation with zero changes to the `Dispatcher`.

---

## 12. OpenTelemetry integration (traces & metrics)

We **do not reinvent** tracing, metrics, or context propagation. OTel produces spans and
metrics; we adapt them into _our_ delivery layer so all four signals share one queue, one
retry policy, one circuit breaker, and one endpoint.

```mermaid
graph TD
    subgraph OTEL["OpenTelemetry"]
        API["@opentelemetry/api<br/>active context"]
        TP["TracerProvider + Sampler"]
        MP["MeterProvider + PeriodicReader"]
        INST["auto-instrumentation<br/>http · express · pg · redis ..."]
    end

    subgraph BRIDGE["Our adapters at the OTel boundary"]
        OSE["OtelSpanExporter"]
        OME["OtelMetricExporter"]
        CA["ContextAccessor"]
    end

    INST --> TP --> OSE
    MP --> OME
    API --> CA

    OSE --> DISP["Dispatcher (shared)"]
    OME --> DISP
    DISP --> GW["Ingestion Gateway"]

    CA -. reads traceId/spanId .-> ENR["ContextEnricher<br/>(log/error pipeline)"]
```

Three thin adapters are the entire integration surface:

- **`TracingBridge`** configures the OTel `TracerProvider`, our resource attributes
  (service, environment, release), the sampler (head sampling, configurable ratio), and
  registers `OtelSpanExporter`.
- **`OtelSpanExporter` / `OtelMetricExporter`** implement OTel's exporter interfaces but
  simply translate to our `Envelope` and hand off to the shared `Dispatcher`. _This is the
  one place OTel and our custom core meet._
- **`ContextAccessor`** wraps `trace.getActiveSpan()` so the log/error `ContextEnricher`
  can stamp the current `traceId` — giving us free correlation between a log line and the
  span it happened inside.

`RuntimeMetrics` registers gauge callbacks for event-loop lag, CPU, and memory against the
OTel meter — no custom time-series machinery of our own.

---

## 13. Composition root & lifecycle

All wiring happens in exactly one place: **`createSdk(config)`**, the composition root.
Nothing else in the codebase constructs a collaborator graph. This is where DI is resolved
and where the choice of concrete implementations (which sources, which exporter) is made.

```mermaid
sequenceDiagram
    participant U as User code
    participant I as index.ts (facade)
    participant CR as createSdk (composition root)
    participant R as Registry
    participant S as Sdk

    U->>I: init(options)
    I->>I: resolveConfig(options)  // defaults ⊕ env ⊕ options, validate
    alt config invalid
        I-->>U: throw ConfigError   // loud, dev-facing, at init only
    end
    I->>CR: createSdk(config)
    CR->>R: register default sources / processors / exporter
    CR->>S: new Sdk(config, registry, pipeline, dispatcher)
    CR->>S: install sources + error hooks + OTel bridges
    CR->>S: register shutdown handlers (SIGTERM/SIGINT)
    CR-->>I: sdk
    I->>I: store as the singleton client
    I-->>U: void  // ready
```

- **`init()`** is the only entry point. If the SDK is disabled or already initialized it is
  a no-op (idempotent).
- **Singleton, but only at the edge.** A single module-level client instance backs the
  functional facade (`getLogger`, `captureException`, `flush`, `shutdown`). The internals
  remain fully DI'd and instantiable in tests — the singleton is a convenience wrapper, not
  a dependency anyone reaches through.
- **`NoopLogger` / `NoopExporter`** (Null Object) back the disabled state so callers never
  branch on "is the SDK on?".

```mermaid
stateDiagram-v2
    [*] --> Uninitialized
    Uninitialized --> Running: init() ok
    Uninitialized --> Disabled: init() with enabled=false / invalid→noop
    Running --> Flushing: flush() / shutdown() / SIGTERM
    Flushing --> Stopped: queue drained or timeout
    Stopped --> [*]
```

---

## 14. End-to-end flows

### A log line, end to end

```mermaid
sequenceDiagram
    participant App as App (logger.info / console.log)
    participant Src as LogSource
    participant Sdk as Sdk (Sink)
    participant Pipe as Pipeline
    participant Disp as Dispatcher
    participant GW as Gateway

    App->>Src: log call
    Src->>Sdk: emit(LogRecord)
    Sdk->>Pipe: run(record)
    Pipe->>Pipe: enrich → redact → filter → sample
    alt dropped
        Pipe-->>Sdk: null (counted, done)
    else survives
        Pipe-->>Sdk: record'
        Sdk->>Disp: enqueue(record')
        Disp->>Disp: batch + gzip + breaker/retry
        Disp->>GW: POST envelope (async)
    end
    Note over App,Sdk: host thread returns immediately after emit()
```

### An uncaught exception

```mermaid
sequenceDiagram
    participant N as Node runtime
    participant H as GlobalErrorHooks
    participant Sdk as Sdk
    participant Disp as Dispatcher

    N->>H: 'uncaughtException'(err)
    H->>Sdk: emit(ErrorEvent{ fatal:true })
    H->>Sdk: flush(timeout)
    Sdk->>Disp: drain queue
    Disp-->>Sdk: flushed (or timed out)
    H->>N: process.exit(1)
    Note over H,N: flush BEFORE exit so the fatal error is never lost
```

---

## 15. Configuration

Resolution precedence (lowest → highest): **built-in defaults → environment variables →
`init()` options**. `resolveConfig()` merges, validates, and returns a **frozen**
`SdkConfig`. Invalid config throws _here_ — the only place the SDK is allowed to throw at
the host, because it's setup-time and developer-facing.

```ts
// SdkOptions — what the user passes (all but dsn optional)
init({
  dsn: 'https://<publicKey>@ingest.pentastack.io/<projectId>',
  environment: 'production',
  release: 'api@1.4.2',
  enabled: true,
  logs: { minLevel: 'info', captureConsole: true },
  pii: { fields: ['password', 'authorization'], redactDefaults: true },
  sampling: { traces: 0.2 }, // OTel head-sampling ratio
  transport: {
    maxBatchSize: 100,
    flushIntervalMs: 5000,
    maxQueueSize: 10_000,
  },
  debug: false,
});
```

`Dsn` is a **value object**: it parses the DSN string once into `{ endpoint, publicKey,
projectId }` and is frozen. Nothing else parses DSNs.

---

## 16. Security & privacy

- **Authentication:** DSN public key per project, sent as the ingest credential. Treated as
  a value object; never logged, never included in diagnostics output.
- **Transport security:** HTTPS/TLS to the gateway; non-TLS endpoints rejected at config
  time unless explicitly opted into for local dev.
- **PII redaction happens in-process, before the queue.** `PiiRedactor` sits early in the
  pipeline so unredacted data never reaches the buffer, disk (if a disk queue is added), or
  the wire. Default redaction patterns are on unless disabled.
- **No secret leakage in diagnostics.** `Diagnostics` writes to the _original_ stderr and
  is gated by `debug`; it scrubs known-sensitive keys and never echoes the DSN.
- **Bounded resource use.** `maxQueueSize` caps memory; drop-oldest prevents unbounded
  growth under backpressure.

---

## 17. Fault isolation: the SDK must never crash the host

This is the principle the whole design is built to protect, so it gets its own section.

```mermaid
graph LR
    HOST["Host application"] -->|crosses boundary| GUARD["guard()"]
    GUARD --> SDKWORK["SDK work<br/>(capture / process / deliver)"]
    SDKWORK -- throws --> CATCH["caught"]
    CATCH --> DIAG["Diagnostics.warn (debug only)"]
    CATCH --> COUNT["increment internal-error counter"]
    GUARD -->|always returns normally| HOST
```

- Every method reachable from host code — a patched `console.log`, an Express middleware,
  the `emit` seam — is wrapped by `guard()`. If SDK code throws, `guard` catches it,
  records it, and returns as if nothing happened.
- Async paths (`Dispatcher`, exporters) never surface rejections to the host; failures are
  retried, counted, or dropped per policy — never re-thrown.
- The internal-error counter is itself a telemetry signal: the SDK reports its own health
  without ever destabilizing the app it observes.

---

## 18. Testing strategy

Target: **85% coverage**, with the hard logic covered by behavior tests.

| Level               | What                                                                   | How                                                                                                                                   |
| ------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Unit**            | Each `Processor`, `RetryPolicy`, `CircuitBreaker`, `Dsn`, `EventQueue` | Pure inputs/outputs. Injected `Clock` + fake randomness make backoff, batching intervals, and breaker timing deterministic.           |
| **Contract**        | Every `LogSource`, `Exporter`, `Integration`                           | One shared test suite per port asserts the contract, run against every implementation — so a new adapter proves conformance for free. |
| **Integration**     | Capture → pipeline → dispatcher → fake exporter                        | Assert an event logged in a fake app arrives at a stub gateway, correctly enriched and redacted.                                      |
| **Fault isolation** | The host-never-crashes guarantee                                       | Force each collaborator to throw; assert the host call still returns and the error is counted.                                        |
| **Framework E2E**   | Express & NestJS sample apps                                           | Real request → assert error captured with request context + traceId.                                                                  |

Because everything is DI'd behind ports, tests construct the exact graph they need and
inject fakes — no global state to reset, no real network, no real timers.

---

## 19. Pattern → class map

Design patterns are present and deliberate — but named for their **role**, not their
pattern. This table is where the pattern intent is recorded.

| Pattern                     | Realized by                                                             | Role in the SDK                                               |
| --------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Facade**                  | `index.ts` (`init`, `getLogger`, …)                                     | One small public surface over the whole machine.              |
| **Composition Root**        | `createSdk`                                                             | The single place the object graph is wired.                   |
| **Dependency Injection**    | every constructor                                                       | Collaborators injected, never reached for.                    |
| **Ports & Adapters**        | `LogSource`, `Integration`, `Exporter`, `Sink`                          | Core depends on interfaces; libraries are pluggable adapters. |
| **Strategy** (role)         | `LogSource` implementations, `RetryPolicy`                              | Interchangeable behavior chosen at composition time.          |
| **Adapter**                 | `PinoSource`, `WinstonSource`, `OtelSpanExporter`, `OtelMetricExporter` | Translate foreign shapes into our model / our delivery.       |
| **Template Method**         | `BaseLogSource`                                                         | Shared install/dispose flow; subclasses fill the hook.        |
| **Chain of Responsibility** | `Pipeline` + `Processor`s                                               | Ordered enrich → redact → filter → sample.                    |
| **Bounded Buffer**          | `EventQueue`                                                            | Absorbs bursts; drop-oldest under pressure.                   |
| **Circuit Breaker**         | `CircuitBreaker`                                                        | Stops hammering a downed gateway.                             |
| **Null Object**             | `NoopLogger`, `NoopExporter`                                            | Disabled state with no `if` branches at call sites.           |
| **Value Object**            | `Dsn`, `LogRecord`, `ErrorEvent`, `SdkConfig`                           | Immutable, self-validating data.                              |
| **Registry**                | `Registry`                                                              | Holds the registered sources / processors / exporter.         |
| **Singleton** (edge only)   | module-level client behind the facade                                   | One client for convenience; internals stay DI'd.              |

---

_End of document. Treat this as the contract for code design. Propose changes here first,
then in code._
