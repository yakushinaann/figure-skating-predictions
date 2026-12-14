import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCatalogMiddleware } from './catalog.js';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const cache = resolve(process.env.ENTRIES_CACHE_DIR || fileURLToPath(new URL('../.isu-cache/', import.meta.url)));
const api = createCatalogMiddleware({ cachePath: join(cache, 'catalog.json'), legacyPath: join(cache, 'entries.json') });
const sha = process.env.RENDER_GIT_COMMIT;
const version = JSON.stringify({ sha: /^[a-f0-9]{40}$/.test(sha ?? '') ? sha : null });
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2',
};

createServer((request, response) => api(request, response, async () => {
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/api/version') {
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      }).end(request.method === 'HEAD' ? undefined : version);
      return;
    }
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(resolve(root) + sep)) {
      response.writeHead(404).end();
      return;
    }
    const data = await readFile(file);
    response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch {
    response.writeHead(404).end();
  }
})).listen(Number(process.env.PORT || 4173), process.env.HOST || '127.0.0.1', function () {
  const { address, port } = this.address();
  console.log(`Figure Skating Predictions: http://${address}:${port}/`);
});
