import { init } from '../src/index';

init({
  dsn: 'http://demo-key@localhost:9000/1',
  service: 'sample-app',
  environment: 'development',
});

console.log('app started');
console.log('processing request');

throw new Error('deliberate crash — crash capture demo');
