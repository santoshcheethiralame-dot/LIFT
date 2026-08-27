/** Serves report.html, for people who would rather not find a file:// URL. */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const port = Number(process.env['PORT'] ?? 4242);
createServer((_req, res) => {
  try {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(readFileSync('report.html'));
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('run `npm run report` first');
  }
}).listen(port, () => console.log('report at http://localhost:' + port));
