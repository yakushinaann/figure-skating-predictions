import { defineConfig } from 'vitest/config';

export default defineConfig({
  envDir: false,
  test: {
    environment: 'jsdom',
    include: ['test/ui/*.test.jsx'],
  },
});
