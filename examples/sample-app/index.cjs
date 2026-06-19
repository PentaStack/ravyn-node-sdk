const { init } = require('../../dist/index.cjs');

const sdk = init({
  dsn: 'http://publickey@localhost:9000/1',
  service: 'sample-app',
  environment: 'development',
});

console.log('hello');

void (async () => {
  await sdk.deliver();
})();
