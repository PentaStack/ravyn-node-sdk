import { createServer } from 'node:http';

const port = 9000;

createServer((request, response) => {
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    console.log(`${request.method} ${request.url}`);
    console.log(body);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(body);
  });
}).listen(port, () => console.log(`collector listening on http://localhost:${port}`));
