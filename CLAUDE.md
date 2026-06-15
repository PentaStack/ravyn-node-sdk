# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

The **Pentastack Node.js SDK** (`@pentastack/sdk`) — a TypeScript client that instruments a
Node.js app and ships four telemetry signals (logs, errors, traces, metrics) to the Pentastack
ingestion gateway. _Capture → process → deliver_, without ever crashing the host.

The repo is **docs-first and currently greenfield**: only `docs/` exists. `docs/ARCHITECTURE.md`
is the canonical contract for code design and `docs/ROADMAP.md` is the build order. **Read
`docs/ARCHITECTURE.md` before writing or reviewing any code** — if code and that doc disagree,
one of them is a bug; keep them in sync (propose doc changes first, then code).

## Zero-tolerance code rules

These override defaults and are grounds for rejecting a change:

- **Strongly typed.** No `any`, no `as`, no unnecessary casting, no unnecessary nullables.
  Everything has a type.
- **No comments.** None.
- **One thing per file.** Files are self-descriptive and single-responsibility. Interfaces →
  `interfaces/`, types → `types/`, constants → `constants/`, schemas → `schemas/`. Two unrelated
  things never share a file.
- **Naming.** Descriptive, simple English, CamelCase; long names are fine when they add clarity.
  Role-based, **never pattern-suffixed** (`LogSource`, not `LogCaptureStrategy`; `createExporter`,
  not `ExporterFactory`; `RetryPolicy`, not `RetryStrategy`). The pattern→class map in
  `docs/ARCHITECTURE.md` §19 is where pattern intent lives — not in type names.
- **SOLID, always.** Methods/functions readable and clean; one reason to change per class.
- **Reuse over redeclaration.** Never duplicate a type — derive with `Pick`/`Omit`/`Partial`/etc.

## Non-negotiable design principles

Condensed from `docs/ARCHITECTURE.md` §3 — a reviewer rejects a PR for violating these (§3's
Single Responsibility principle is covered under the code rules above):

1. **The SDK never throws into the host.** Every host-reachable boundary is wrapped by `guard()`;
   an SDK fault degrades the SDK, never the app.
2. **Importing the package has no side effects.** Nothing starts until `init()`.
3. **Dependency injection everywhere.** Collaborators arrive via constructor. The _only_ place
   wiring happens is the composition root `createSdk(config)`. Never `new` a collaborator or reach
   for a global in business logic.
4. **Program to ports, not implementations.** Key ports: `LogSource`, `Integration`, `Exporter`,
   `Sink`, `Processor`. The core knows nothing about Pino/Express/HTTP/OTel — those are adapters.
5. **Immutability at rest.** Resolved config and value objects are frozen; processors return new
   events, never mutate in place.
6. **No hidden time or randomness.** Time via injected `Clock`; jitter via injected randomness.
7. **Fail closed on config, fail open on runtime.** Bad config throws _at `init()` only_ (loud,
   dev-facing). Runtime hiccups are swallowed and counted (quiet, operator-facing).

## Architecture shape

Layered (**capture → processing → delivery**) over a ports-and-adapters core; telemetry flows
strictly downward. `Sdk` _is_ the `Sink` — sources push events into it, it runs the `Pipeline`
(`ContextEnricher → PiiRedactor → LevelFilter → RateSampler`), then hands survivors to the
`Dispatcher` (`EventQueue → Batcher → Compressor → RetryPolicy + CircuitBreaker → Exporter`).

**Custom core** owns logs/errors/transport. **OpenTelemetry** owns traces, metrics, and context
propagation; the only meeting point is `OtelSpanExporter`/`OtelMetricExporter`, which translate
OTel data into the shared `Dispatcher` so all four signals share one queue, retry, breaker, and
endpoint. See §5–§13 for the full module layout and object graph.

## Build order

`docs/ROADMAP.md` defines vertical-slice phases — no throwaway code; each phase swaps a stub for
the real thing. Phase 1 is the walking skeleton (console → buffer → naive POST through the real
seams). Useful MVP by end of Phase 3 (reliable logs + crash reporting).

**Security gate:** PII redaction (`PiiRedactor`) and TLS enforcement are sequenced at Phase 8 but
are prerequisites before _any_ real/production traffic — pull them forward if real user data flows
earlier. Never skip.

## Toolchain (locked, not yet scaffolded)

No `package.json` exists yet. When scaffolding, these are the settled choices:

- TypeScript, dual **ESM + CJS** build via **tsup**.
- Single package, **subpath exports** (`.`, `./express`, `./nestjs`). Third-party loggers and
  frameworks are optional **`peerDependencies`**, never hard deps.
- Tests: **Jest**, target **85%** coverage. Port **contract suites** (`LogSource`, `Exporter`,
  `Integration`) run against every implementation. Determinism via injected `Clock` + fake
  randomness — no real timers, no real network. Each roadmap phase leaves the runnable check named
  in its "Done when".

## After every implementation

End the chat with a **Review Order**: the files you changed listed in the order I should read them
to follow the change top-to-bottom (entry point → dependencies → leaves), one per line.
