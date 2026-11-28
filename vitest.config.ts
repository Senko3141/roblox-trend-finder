import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts, whose root is the web app.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 20_000 },
});
