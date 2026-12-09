import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  main: {
    build: {
      // Workspace TS source must be bundled, not required at runtime.
      externalizeDeps: { exclude: ['@pos/shared', 'zod'] },
      rolldownOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          core: resolve('src/core/index.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      // Sandboxed preloads can only require 'electron'; bundle everything else.
      externalizeDeps: false,
    },
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src'),
      },
    },
    plugins: [react(), tailwindcss()],
    build: {
      minify: true,
    },
  },
});
