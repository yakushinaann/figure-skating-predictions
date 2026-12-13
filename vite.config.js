import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { createEntriesService } from './server/entries.js';

const entries = createEntriesService({
  cachePath: fileURLToPath(new URL('./.isu-cache/entries.json', import.meta.url)),
});

export default defineConfig({
  server: { host: '127.0.0.1', strictPort: true },
  plugins: [{
    name: 'isu-entries',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split('?')[0] !== '/api/entries' || request.method !== 'GET') return next();
        const result = await entries();
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.setHeader('Cache-Control', 'no-store');
        response.statusCode = result.status === 'unavailable' ? 503 : 200;
        response.end(JSON.stringify(result));
      });
    },
  }],
});
