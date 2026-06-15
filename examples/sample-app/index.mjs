import { init } from '../../dist/index.js';

const sdk = init({
  dsn: 'http://publickey@localhost:9000/1',
  service: 'sample-app',
  environment: 'development',
});

console.log('hello');

await sdk.deliver();
