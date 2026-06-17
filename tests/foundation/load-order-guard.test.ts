import { detectEarlyLoad } from '../../src/foundation/load-order-guard';
import { TestDiagnostics } from '../support/test-diagnostics';

it('warns when a pino path is in the cache', () => {
  const diagnostics = new TestDiagnostics();
  detectEarlyLoad({ '/app/node_modules/pino/lib/pino.js': {} }, diagnostics);
  expect(diagnostics.warnings).toHaveLength(1);
  expect(diagnostics.warnings[0]).toContain('pino');
});

it('does not warn when neither logger is in the cache', () => {
  const diagnostics = new TestDiagnostics();
  detectEarlyLoad({ '/app/node_modules/lodash/index.js': {} }, diagnostics);
  expect(diagnostics.warnings).toHaveLength(0);
});

it('does not warn or throw when the cache is undefined', () => {
  const diagnostics = new TestDiagnostics();
  expect(() => detectEarlyLoad(undefined, diagnostics)).not.toThrow();
  expect(diagnostics.warnings).toHaveLength(0);
});

it('warns for winston too', () => {
  const diagnostics = new TestDiagnostics();
  detectEarlyLoad({ '/x/node_modules/winston/lib/winston.js': {} }, diagnostics);
  expect(diagnostics.warnings.some((w) => w.includes('winston'))).toBe(true);
});
