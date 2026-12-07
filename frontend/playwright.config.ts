import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig } from '@playwright/test'

/**
 * End-to-end tests drive the real dashboard against the real backend.
 *
 * Both are started here on their own ports, so the tests never touch a copy you
 * already have running, and the backend writes to a throwaway in-memory database.
 */
const here = dirname(fileURLToPath(import.meta.url))
const backend = join(here, '..', 'backend')
const windows = process.platform === 'win32'
const python = windows
  ? join(backend, '.venv', 'Scripts', 'python.exe')
  : join(backend, '.venv', 'bin', 'python')

const API_PORT = 8711
const WEB_PORT = 5183

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false, // the tests share one simulated world
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    viewport: { width: 1440, height: 900 },
    // Use the browser already on the machine: Edge on Windows, Chromium elsewhere.
    channel: process.env.PW_CHANNEL ?? (windows ? 'msedge' : undefined),
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `"${python}" -m uvicorn app.main:app --port ${API_PORT}`,
      cwd: backend,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        MEDROUTE_DATABASE_URL: 'sqlite:///:memory:',
        MEDROUTE_SPEED: '1',
        GEMINI_API_KEY: '',
      },
    },
    {
      command: `pnpm exec vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: { MEDROUTE_BACKEND: `http://127.0.0.1:${API_PORT}` },
    },
  ],
})
