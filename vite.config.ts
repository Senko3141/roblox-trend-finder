import { existsSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  // Guard rail: the Pages site is public, so a plaintext payload must never be built into it in CI.
  if (process.env.CI && existsSync('web/public/payload.json')) {
    throw new Error('web/public/payload.json exists in a CI build; only payload.enc.json may be published.');
  }
  return {
    root: 'web',
    base: './', // works at https://<user>.github.io/<repo>/ without hardcoding the repo name
    plugins: [react()],
    build: { outDir: '../dist', emptyOutDir: true },
  };
});
