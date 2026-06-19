# Issue 1 — PiiRedactor + `pii` config + pipeline wiring

**Type:** AFK · **Slice of** `docs/implementations/phase-8/specs/phase-8-processing-security.md`

## What to build

The security gate, end to end. A user-configurable `pii` block flows through `resolveConfig`
into a concrete field list; a new `PiiRedactor` `Processor` masks sensitive values **by field
name** on `LogRecord.attributes`, recursively, with frozen output; it is wired into the
`Pipeline` immediately after `ContextEnricher` so nothing unredacted ever reaches the
`EventQueue`. Verifiable by feeding the redactor a `LogRecord` directly **and** end-to-end
through the real `Pipeline`.

**Redaction defaults + config:**

- `src/constants/redaction-defaults.ts` — default sensitive field names (auth headers,
  `password`/`token`-like keys: `password`, `passwd`, `token`, `access-token`, `refresh-token`,
  `secret`, `client-secret`, `authorization`, `cookie`, `set-cookie`, `apikey`, `api-key`,
  `x-api-key`).
- `src/config/pii-options.ts` — new `PiiOptions` interface `{ fields?: string[]; redactDefaults?: boolean }`
  (matches ARCHITECTURE §15).
- `src/config/options.ts` — add `pii?: PiiOptions`.
- `src/config/config.ts` — add resolved `redact: readonly string[]`.
- `src/config/resolve-config.ts` — resolve `redact`: `redactDefaults !== false` →
  `redactionDefaults ⊕ (pii.fields ?? [])`; `redactDefaults === false` → `pii.fields ?? []`.
  Frozen.

**Type guards (no `as`):**

- `src/model/is-log-record.ts` — `isLogRecord(event): event is LogRecord` (`event.kind === 'log'`).
- `src/foundation/is-plain-object.ts` — `isPlainObject(value): value is Record<string, unknown>`
  (`typeof === 'object' && !== null && !Array.isArray`).

**`PiiRedactor` (`src/processing/pii-redactor.ts`):**

- Implements `Processor`. Constructor takes `(fields: readonly string[])`; lower-cases them
  into a `ReadonlySet` for case-insensitive matching.
- `process(event)`: pass through unchanged unless `isLogRecord(event)` **and** `attributes`
  is defined; otherwise return a frozen copy with redacted `attributes`.
- Recursion: a key matching the field set → `'[REDACTED]'`; arrays mapped element-wise;
  plain objects recursed; everything else passed through. All produced objects/arrays frozen.

**Pipeline wiring (`src/sdk.ts`):**

- Register `new PiiRedactor(config.redact)` in the `Pipeline` **immediately after**
  `contextEnricher` (a one-line addition; §10 order preserved).

## Acceptance criteria

- [ ] `PiiOptions` referenced by `SdkOptions`; `SdkConfig` carries a resolved frozen
  `redact` list; `resolveConfig` honours `redactDefaults` true/false — asserted by
  `resolve-config-pii.test.ts`.
- [ ] A `LogRecord` whose `attributes` carry `password` and `Authorization` (mixed case, incl.
  nested objects and arrays of objects) arrives with those values `[REDACTED]`; non-sensitive
  values survive; a user-configured custom field is also masked — asserted by `pii-redactor.test.ts`.
- [ ] The redactor returns a new **frozen** event (not the same reference) and never mutates
  input; non-log events and logs without `attributes` pass through untouched.
- [ ] `PiiRedactor` is wired into the `Pipeline` immediately after `ContextEnricher`;
  end-to-end through the real `Pipeline`, unredacted data never reaches the `EventQueue` —
  asserted by an integration-style test.
- [ ] No `as`; narrowing uses `isLogRecord`/`isPlainObject` guards.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1–7 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

None - can start immediately.
