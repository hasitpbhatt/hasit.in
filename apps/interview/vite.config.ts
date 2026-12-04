import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `npm run dev` in the repo root serves the Worker on :8787. Vite proxies the
// four API routes to it so the SPA runs same-origin in development, exactly as
// it does in production (localStorage and IndexedDB keys survive the cutover).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5176,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
})
