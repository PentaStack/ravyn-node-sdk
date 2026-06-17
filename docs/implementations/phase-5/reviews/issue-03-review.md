# Review: Issue 3 — Integration port + ExpressIntegration + E2E

## Verdict

**PASS WITH FIXES** — ship-quality. Both fixes are test hygiene, not production code. Nothing blocks Issue 4.

Empirically verified: all 175 tests pass (`npx jest`), `tsc --noEmit` clean, `tsup` builds both
entry points and emits the `dist/integrations/express/{index.js,index.cjs,index.d.ts,index.d.cts}`
files the exports map points at.

## Findings

### Critical (must fix before Issue 4)

None.

### Minor (fix now)

**M1 — Real SDKs created in unit/contract tests leak the batcher interval; no `shutdown()`.**
`tests/integrations/integration-contract.test.ts:12-21` and
`tests/integrations/express-integration.test.ts:15-24` both build a real `createSdk(...)` via a
local `realSdk()` and never tear it down. `createSdk` starts the `Batcher` `setInterval`
(`src/sdk.ts:191-194`), so the timer stays live after the test ends. This is the source of the
"A worker process has failed to exit gracefully" / "Jest did not exit one second after the test
run" warnings observed on the Issue-3 run. Fix: `afterEach(() => sdk.shutdown())`, or hold the SDK
in a variable and shut it down. (Note: `tests/integration/request-context.test.ts:91` *does* call
`sdk.shutdown()` — so the E2E is clean; only the two new files under `tests/integrations/` leak.)

**M2 — Middleware guard fallback path is untested.** The issue doc requires "both handlers wrapped
by `guard()`" (`03-express-integration.md:93`). `express-integration.test.ts` covers the
errorHandler throwing path (lines 79-104) but never exercises the middleware fallback at
`src/integrations/express/express-integration.ts:28-31` (`if (ctx === undefined) { next(); return; }`).
A throwing `Randomness` would prove the middleware degrades to a plain `next()` and never breaks
the chain. Not on the formal acceptance checklist, so it is a coverage gap rather than a failed
criterion — but it is the half of the guard requirement that is currently unproven.

### Nitpicks (optional)

**N1 — `realSdk()` is duplicated** across `integration-contract.test.ts:12-21` and
`express-integration.test.ts:15-24`, and inlined again in `request-context.test.ts:49-59`. Three
copies of the same six-dependency wiring. A shared `tests/support/make-test-sdk.ts` would honor
"reuse over redeclaration." Test-only, so low stakes.

**N2 — E2E seeds both the SDK and the integration with `FixedRandomness(1)`**
(`request-context.test.ts:55,60`). The correlation assertion is still sound (see AC notes), but a
distinct seed for the integration would make `log.traceId === error.traceId` a sharper signal that
the *integration's* span context is the one flowing through, not an accidental match.

**N3 — Contract suite file mixes the shared helper and a concrete invocation.** `describeIntegrationContract`
is exported from `integration-contract.test.ts` *and* the same file runs it for `ExpressIntegration`
(lines 45-47). Harmless and common for shared contract suites, but strictly "two things in one
file." Issue 4 will import the export for `NestIntegration`, so leaving it is the pragmatic call.

## Ponytail lens (over-engineering / YAGNI)

Clean. No findings worth acting on.

- `ExpressIntegration` (43 lines) is minimal: store/clear `sdk`, two handlers, nothing speculative.
- `createRequestSpanContext` (10 lines) is exactly as thin as it should be — pure, injected
  randomness, no config knobs.
- No dead code, no unused params, no premature abstraction. Every file earns its place
  (`integration.ts` is the port Issue 4 needs; `request-span-context.ts` is shared by future
  integrations).

## Lazy-senior-critic lens (CLAUDE.md + correctness)

All clear on the points that matter:

- **No `any`, no `as`, no comments.** Error params typed `unknown`; Express types imported as
  `import type` (`express-integration.ts:2`) so they are erased — no runtime dep on `express`,
  consistent with the optional peer.
- **`setup(sdk)` is single-arg** (`integration.ts:5`); `Randomness` arrives via the constructor
  (`express-integration.ts:13`), per DI principle 3. Correct.
- **Middleware guard placement is exactly right** (`express-integration.ts:25-32`): `guard()` wraps
  ONLY ID-gen + `setSpanContext`; `context.with(ctx, next)` is OUTSIDE the guard, with a
  `next()` fallback when the guard returns `undefined`. This is the single most important
  correctness point in the issue and it is implemented correctly — a swallowed SDK fault still
  advances the Express chain.
- **`errorHandler` arity is 4** with named params (`err, _req, _res, next`,
  `express-integration.ts:37`) so Express recognizes it as error middleware; `next(err)` runs
  unconditionally OUTSIDE the guard (line 39), so the host's error chain is preserved even when
  `captureException` throws. Verified by `express-integration.test.ts:79-104`.
- **No double-capture risk.** An error thrown in an Express route is caught by Express and routed
  to `errorHandler` → `captureException`; it never surfaces as a process `uncaughtException`, so
  `GlobalErrorHooks` (`src/capture/errors/global-error-hooks.ts:12`) cannot also fire for the same
  error. The two paths are mutually exclusive.
- **Security.** Decoded the real exported payload with a `SECRETKEY` publicKey in the DSN: the
  publicKey/endpoint appear NOWHERE in any event. `context` carries only
  `{service, environment, traceId, spanId}` (`context-enricher.ts:15-23`); the error event adds
  `name/message/stack/fatal`. No DSN leak into context or attributes.

## Acceptance criteria check

| Criterion | Status | Notes |
|---|---|---|
| `integration.ts` exports `Integration` with `name`/`setup`/`teardown` | PASS | `src/integrations/integration.ts:3-7`. |
| `createRequestSpanContext`: traceId 32 hex, spanId 16 hex | PASS | `request-span-context.ts:5-8`; verified `Buffer.alloc(16,1).toString('hex')` → 32 chars, `(8,1)` → 16. |
| `middleware()` opens valid OTel context, accessor non-null in handler | PASS | `express-integration.ts:23-34`; asserted `express-integration.test.ts:30-50` (traceId `/^[a-f0-9]{32}$/`, spanId `/^[a-f0-9]{16}$/`). |
| `errorHandler()` calls `captureException(err)` and always `next(err)` | PASS | `express-integration.ts:36-41`; asserted `express-integration.test.ts:53-104`, including the captureException-throws case. |
| `describeIntegrationContract` passes for `ExpressIntegration` | PASS | `integration-contract.test.ts:23-47`; covers non-empty name, teardown→setup re-entry, teardown-before-setup. |
| E2E: `log.traceId === error.traceId`, both `/^[a-f0-9]{32}$/`, not all-zeros | PASS | `request-context.test.ts:82-88`; one `LogRecord` (console.log → ConsoleSource) + one `ErrorEvent` (throw → errorHandler → captureException) reach the in-memory exporter; correlation confirmed in decoded payload (`0101…01`). |
| `@pentastack/sdk/express` subpath resolves, re-exports `ExpressIntegration` | PASS | `package.json:16-20` exports map + `src/integrations/express/index.ts:1`; `tsup.config.ts:4` entry; dist files emitted and present. |
| `npm run build` and `npm run typecheck` clean (incl. new entry) | PASS | Both ran clean; build emitted both entries + all `.d.ts`/`.d.cts`. |
| All Phase 1-4 tests pass unchanged | PASS | Full suite 47 suites / 175 tests green. |
| Strongly typed, no comments, one thing per file | PASS | No `any`/`as`/comments; `import type` for Express; see N3 for the one shared-suite-plus-invocation file (intentional for the contract pattern). |

## Review order

1. `src/integrations/integration.ts`
2. `src/integrations/request-span-context.ts`
3. `src/integrations/express/express-integration.ts`
4. `src/integrations/express/index.ts`
5. `package.json`
6. `tsup.config.ts`
7. `tests/integrations/integration-contract.test.ts`
8. `tests/integrations/express-integration.test.ts`
9. `tests/integration/request-context.test.ts`
