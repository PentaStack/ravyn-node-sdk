# Plan — Full `console` capture + log `level`

Closes gaps #1 (console.*) and #5a (severity) from `../capture-coverage-gaps.md`. Capture every
logging method on the global `console` with a correct severity, and add `level` to the log model so
every source records it.

## Scope

**In:** `console.debug / log / info / warn / error / trace`; a `level` field on `LogRecord`
populated by all four log sources (console, pino, winston, stdout).

**Out (tracked in the gaps doc, not this plan):** require-time pino/winston interception for
user-defined loggers (#2, #3), `StderrSource` (#5b), `LevelFilter` (#5a filter half), promoting
logged `Error`s to `ErrorEvent` (#4). This plan adds the `level` field the future `LevelFilter`
needs, but does not build the filter.

## Decisions (defaults — override if wrong)

1. **Methods captured:** the six level-bearing console methods above. The formatting/diagnostic
   helpers (`table`, `dir`, `group*`, `count*`, `time*`, `assert`, `clear`) are out of scope — they
   carry no natural severity and are low-value as telemetry; their stdout output is still picked up
   by `StdoutSource`. Patching the method (not the stream) means `warn`/`error`/`trace` are caught
   before they reach stderr, so no `StderrSource` is needed for console.
2. **`level` is required on `LogRecord`** (rule: no unnecessary nullables). Every source supplies
   it; raw stdout defaults to `info`. This is why the change touches all four sources and the
   exact-shape integration test.
3. **Taxonomy:** `trace | debug | info | warn | error | fatal` — syslog-ish, covers pino (incl.
   `fatal`) and winston.
4. **Message fidelity:** build the message with `node:util` `format(...parts)` instead of
   `parts.map(String).join(' ')`. Renders objects properly (fixes the `[object Object]` seen in the
   demo) and matches exactly what `console` prints.

## Level mappings

| Source | Input | → Level |
| --- | --- | --- |
| console | method name | `debug→debug`, `log→info`, `info→info`, `warn→warn`, `error→error`, `trace→trace` |
| pino | numeric | `10→trace, 20→debug, 30→info, 40→warn, 50→error, 60→fatal` (nearest-floor for in-between) |
| winston | string | `error→error, warn→warn, info→info, http→debug, verbose→debug, debug→debug, silly→trace`; unknown → `info` |
| stdout | raw text | `info` |

## New files (one thing each)

| File | Contents |
| --- | --- |
| `src/types/level.ts` | `export type Level = 'trace' \| 'debug' \| 'info' \| 'warn' \| 'error' \| 'fatal'` |
| `src/types/console-methods.ts` | structural view type for typed patching (see below) — avoids `as` |
| `src/constants/console-method-levels.ts` | `Record<ConsoleMethod, Level>`; export `ConsoleMethod = keyof typeof …` (reuse, no duplicate union) |
| `src/capture/sources/pino-level.ts` | `levelFromPinoNumber(value: number): Level` |
| `src/capture/sources/winston-level.ts` | `levelFromWinstonName(name: string): Level` |

## Changed files

| File | Change |
| --- | --- |
| `src/model/log-record.ts` | add `level: Level` (required) |
| `src/capture/sources/console-source.ts` | patch the full method set, map → level, `util.format` message, restore all on dispose |
| `src/capture/sources/pino-source.ts` | set `level` via `levelFromPinoNumber(entry.level)` |
| `src/capture/sources/winston-source.ts` | set `level` via `levelFromWinstonName(info.level)` |
| `src/capture/sources/stdout-source.ts` | set `level: 'info'` |
| `docs/ARCHITECTURE.md` | sync the log-record shape to include `level` (doc is canonical; update before/with code) |

## `ConsoleSource` design

Replace the single-method patch with a typed loop over the constant's keys. Clean-code guarantees:
no `any`, no `as`, originals restored, `writeGuard` behaviour preserved.

```ts
// src/types/console-methods.ts
import { ConsoleMethod } from '../constants/console-method-levels';
export type ConsoleMethods = Record<ConsoleMethod, (...parts: unknown[]) => void>;
```

`console` is structurally assignable to `ConsoleMethods` (each method is `(...data) => void`), so we
get a typed handle with **no cast**:

```ts
private readonly view: ConsoleMethods = console;
private readonly originals = new Map<ConsoleMethod, (...parts: unknown[]) => void>();

protected doInstall(): void {
  for (const method of consoleMethods) {            // consoleMethods = keys of the constant
    const original = this.view[method].bind(console);
    this.originals.set(method, original);
    this.view[method] = (...parts: unknown[]): void => {
      const level = consoleMethodLevels[method];
      guard(
        () => this.sink.emit(this.toLogRecord(parts, level)),
        (error) => this.diagnostics.record(error)
      );
      this.forward(original, parts);
    };
  }
}

protected doDispose(): void {
  for (const [method, original] of this.originals) this.view[method] = original;
  this.originals.clear();
}

private forward(original: (...parts: unknown[]) => void, parts: unknown[]): void {
  if (this.writeGuard !== undefined) this.writeGuard.active = true;
  try {
    original(...parts);
  } finally {
    if (this.writeGuard !== undefined) this.writeGuard.active = false;
  }
}

private toLogRecord(parts: unknown[], level: Level): LogRecord {
  return Object.freeze({
    kind: 'log', source: this.name, level, timestamp: this.clock.now(),
    message: format(...parts), attributes: undefined,
    context: { service: this.service, environment: this.environment },
  });
}
```

`format` from `node:util`. `forward` keeps the `writeGuard` dance so `StdoutSource` doesn't
double-capture stdout-targeting methods; stderr methods are unaffected (harmless).

## Tests

- **New `tests/capture/console-source.test.ts`:** each of the six methods → correct `level` and
  `format`-rendered message (incl. an object arg → not `[object Object]`); forwards to the real
  method (spy); `dispose()` restores all six; `writeGuard.active` true during forward, false after.
- **`tests/integration/full-log-capture.test.ts`:** the `toEqual` events block now needs `level` —
  pino `30 → 'info'`, winston `'info' → 'info'`, stdout `'info'`. (Exact-match, will fail otherwise.)
- **`tests/capture/pino-source.test.ts` / `winston-source.test.ts`:** add a case proving mapping
  (e.g. pino `50 → 'error'`, winston `'warn' → 'warn'`).
- **`tests/capture/stdout-source.test.ts`:** assert `level: 'info'` (uses `toMatchObject`, additive).
- **`tests/capture/log-source-contract.test.ts`:** console trigger still valid; assert `level`
  present on the emitted record.
- Keep coverage ≥ 85%.

## Order of work

1. `types/level.ts`, `types/console-methods.ts`, `constants/console-method-levels.ts`,
   `sources/pino-level.ts`, `sources/winston-level.ts`.
2. `model/log-record.ts` — add `level`.
3. Update the four sources.
4. `npm run typecheck` (catches every now-missing `level`).
5. Tests (new + updated); `npm test`; confirm coverage.
6. Sync `docs/ARCHITECTURE.md` log-record shape.
7. **Update `docs/capture-coverage-gaps.md`** — see next section.

## Done when

`console.debug/log/info/warn/error/trace` each emit a `LogRecord` with the right `level` and a
faithful message; pino/winston/stdout records all carry `level`; `npm run typecheck` and `npm test`
are green with coverage ≥ 85%. Implementation ends with a **Review Order** per `CLAUDE.md`.

## Final step — update the gaps document

After the code lands, edit `docs/capture-coverage-gaps.md`:

- Coverage matrix: flip `console.log` to "all methods ✅ with level"; change the `console.info/debug`
  and `console.warn/error/trace` rows to ✅ (`source: console`, correct level); flip the
  **severity/level** row to ✅ (`LogRecord.level` exists) with a note that the `LevelFilter` itself
  is still pending.
- "Gaps in detail" §1 and §5 (severity half): mark resolved, leaving the stderr-source and
  LevelFilter-implementation parts as still open.
- Remediation table + "Suggested order": strike the now-done console/level items; keep #2/#3 (user
  pino/winston), #4 (errors), #5b (stderr), and the LevelFilter as the remaining work.
- Note that `ARCHITECTURE.md` was synced.
