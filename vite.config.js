import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { createCatalogMiddleware } from './server/catalog.js';

export default defineConfig({
  server: { host: '127.0.0.1', strictPort: true },
  plugins: [{
    name: 'competition-catalog',
    configureServer(server) {
      server.middlewares.use(createCatalogMiddleware({
        cachePath: fileURLToPath(new URL('./.isu-cache/catalog.json', import.meta.url)),
        legacyPath: fileURLToPath(new URL('./.isu-cache/entries.json', import.meta.url)),
      }));
    },
  }],
});
