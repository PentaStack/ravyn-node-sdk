# Issue 2 — Real HTTP delivery + demoable sample app & collector

**Type:** AFK · **Slice of** `docs/specs/phase-1-walking-skeleton.md`

## What to build

Swap the stub `Exporter` for a naive `HttpExporter` that POSTs the buffered batch as the
canonical `Envelope` JSON, using global `fetch`, to the `Dsn` endpoint — same delivery seam, no
retry / gzip / breaker (those are Phase 2). Add the demo surface: a plain Node sample app that
calls `init()` then `console.log("hello")`, and a throwaway `node:http` collector over plain
`http://localhost` that receives and echoes request bodies.

With the collector running, `npm run dev` produces a real POST whose body is the canonical
`Envelope`. `HttpExporter` is wired in `createSdk` (replacing the stub); a transport failure is
swallowed and never reaches the host.

## Acceptance criteria

- [ ] `HttpExporter` POSTs the `Envelope` JSON to the `Dsn` endpoint via global `fetch` and returns an `ExportResult`.
- [ ] `createSdk` wires `HttpExporter` behind the unchanged delivery seam (the stub from Issue 1 is no longer the default).
- [ ] A sample app calls `init()` then `console.log("hello")`; a throwaway `node:http` collector receives and echoes the body.
- [ ] With the collector running, `npm run dev` results in a POST whose body equals the canonical `Envelope` with `events[0].message === "hello"` and `context: { service, environment }` (spec criterion #2).
- [ ] The DSN / public key is **never** logged or echoed — not even in diagnostics.
- [ ] A transport/`fetch` failure is caught; the host `console.log` call still returns normally (full fault-isolation coverage is Issue 4).

## Blocked by

- Issue 1 — Walking skeleton.
