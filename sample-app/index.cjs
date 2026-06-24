require('pino');
require('winston');
const { init, captureException, flush } = require('../dist/index.cjs');

const sdk = init({
  dsn: 'http://demo-key@localhost:9000/1',
  service: 'sample-app',
  environment: 'development',
  release: 'sample-app@1.0.0',
  metrics: {
    intervalMs: 500,
  },
});

if (!sdk) {
  process.stderr.write('[app] SDK disabled — nothing to demo\n');
  process.exit(1);
}

console.log('console.log — user signed in', { userId: 'u-1' });

const pino = require('pino');
const log = pino({});
log.info({ userId: 'u-1' }, 'pino info — captured with zero SDK wiring');
log.warn({ latencyMs: 480 }, 'pino warn — slow downstream');
log.error({ stage: 'charge' }, 'pino error — gateway timeout');

const winston = require('winston');
winston.info('winston info — order created', { orderId: 'o-9' });
winston.warn('winston warn — retrying payment', { retries: 2 });
winston.error('winston error — payment declined', { code: 'card_declined' });

try {
  JSON.parse('{ not json }');
} catch (error) {
  captureException(error);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

sleep(700)
  .then(() => flush())
  .then(() => {
    process.stderr.write('[app] flushed logs + caught error + runtime metrics to collector\n');
    setTimeout(() => {
      throw new Error('uncaught crash — boom');
    }, 50);
  });
