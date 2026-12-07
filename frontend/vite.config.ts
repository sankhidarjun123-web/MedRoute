import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Where the backend listens. Port 8000 is often taken by other software, so the project uses 8700.
const BACKEND = process.env.MEDROUTE_BACKEND ?? 'https://medroute-u392.onrender.com'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    // The dashboard talks to the backend through this proxy, so both share one origin.
    proxy: { '/api': { target: BACKEND, changeOrigin: false } },
  },
  // The dashboard is served from the same computer it runs on, so one larger bundle
  // costs nothing; this keeps the build output free of a warning that does not apply.
  build: { chunkSizeWarningLimit: 900 },
  preview: {
    port: 4173,
    proxy: { '/api': { target: BACKEND, changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/api/schema.d.ts', 'src/main.tsx'],
    },
  },
})
