const { init, flush, shutdown } = require('../dist');

init({ dsn: 'http://demo-key@localhost:9000/1', service: 'trace-demo', environment: 'development' });

const express = require('express');
const http = require('node:http');

const app = express();
app.get('/work', (_req, res) => {
  console.log('handling /work');
  res.status(200).send('ok');
});

const server = app.listen(0, () => {
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  http.get('http://127.0.0.1:' + port + '/work', (res) => {
    res.on('data', () => {});
    res.on('end', async () => {
      await flush();
      await shutdown();
      server.close();
      console.log('trace-demo done — check the collector for the http -> express span tree sharing the log traceId');
    });
  });
});
