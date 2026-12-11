/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/**
 * The app is static. Its three server routes (`/api/chat`, `/api/fetch`,
 * `/api/book-summary`) are served by the unified Worker in `src/apps/quizify`,
 * not by a Vite middleware. Run the repo root `npm run dev` (wrangler) to
 * exercise them locally.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    // Shared auth UI must render with Quizify's copy of React.
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    // The Worker (repo root `npm run dev`) owns /api/chat, /api/fetch and
    // /api/book-summary. Proxying keeps the app's relative URLs unchanged.
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version),
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    exclude: ['node_modules/**', '.kilo/**', '.opencode/**', 'tests/e2e/**'],
  },
});
