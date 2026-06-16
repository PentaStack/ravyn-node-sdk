# Issue 2 — Compression: gzip the batch + `Content-Encoding`, collector decodes

**Type:** AFK · **Slice of** `docs/implementations/phase-2/specs/phase-2-reliable-delivery.md`

## What to build

A thin vertical that compresses the outbound batch and proves it round-trips. The `Dispatcher`
runs the assembled `Envelope` through a `Compressor` (gzip via `node:zlib`) before it reaches
the `HttpExporter`; the exporter sends the gzip body with a `Content-Encoding: gzip` header; the
throwaway collector decodes it back to the canonical `Envelope`.

End-to-end behavior:

- `Compressor` gzips a serialized batch payload — a single-responsibility class, no other job.
- `HttpExporter` sends the compressed body and sets `Content-Encoding: gzip`. No other headers
  change; the DSN/public key handling is untouched.
- The collector (`sample-app/collector.ts`) gunzips the body and logs the decoded `Envelope`,
  so the demo still shows the readable wire shape.

## Acceptance criteria

- [ ] The POST body is gzip-compressed and carries `Content-Encoding: gzip` (spec criterion #4).
- [ ] The collector decodes the body back to the canonical `Envelope` and it matches what was sent.
- [ ] Round-trip test: gzip → gunzip yields the original `Envelope` (no real network needed for the unit-level check).
- [ ] `Compressor` is wired only in `createSdk` and injected; no new runtime dependency (uses `node:zlib`).
- [ ] Determinism preserved: tests use `FakeClock`, no real timers or sockets where avoidable.
- [ ] Strongly typed, no comments, one thing per file, role-based names.

## Blocked by

- Issue 1 — Dispatcher seam.
