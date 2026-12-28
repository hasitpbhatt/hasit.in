import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // The local Cloudflare Pages preview proxies this dev server under a
  // *.e2b.app origin; Vite's default host allowlist rejects it (403).
  // Scoped to that suffix instead of accepting every Host header.
  server: {
    allowedHosts: ['.e2b.app'],
  },
})
