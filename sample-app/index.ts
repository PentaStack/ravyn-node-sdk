import pino from 'pino';
import winston from 'winston';
import { init } from '../src/index';

const sdk = init({
  dsn: 'http://demo-key@localhost:9000/1',
  service: 'sample-app',
  environment: 'development',
});

const pinoDestination = sdk?.getPinoDestination();
if (pinoDestination !== undefined) {
  const log = pino(pinoDestination);
  log.info({ userId: 'u-1' }, 'pino structured log');
}

winston.info('winston structured log', { orderId: 'o-9' });

process.stdout.write('raw log\n');

console.log('app started');

throw new Error('deliberate crash — crash capture demo');
