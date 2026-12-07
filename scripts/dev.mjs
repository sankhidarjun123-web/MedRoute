// For working on the code: starts the backend and the dashboard's development server,
// which reloads the page as you edit. To simply use MedRoute, run scripts/start.mjs.
//
//     node scripts/dev.mjs        (or: npm run dev)
//
// Then open http://localhost:5173. Press Ctrl+C to stop both.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const windows = process.platform === 'win32'
const python = windows
  ? join(root, 'backend', '.venv', 'Scripts', 'python.exe')
  : join(root, 'backend', '.venv', 'bin', 'python')
// Port 8000 is often taken by other software, so MedRoute uses 8700 unless told otherwise.
const port = process.env.MEDROUTE_PORT ?? '8700'

function fail(message) {
  process.stderr.write(`\n${message}\n\n`)
  process.exit(1)
}

if (!existsSync(python)) {
  fail('The Python environment is missing. Set the project up first:\n\n    node scripts/setup.mjs')
}
if (!existsSync(join(root, 'frontend', 'node_modules'))) {
  fail('The dashboard has not been installed. Set the project up first:\n\n    node scripts/setup.mjs')
}

process.stdout.write(`\nMedRoute AI\n  dashboard  http://localhost:5173\n  API docs   http://localhost:${port}/docs\n\n`)

const children = [
  spawn(python, ['-m', 'uvicorn', 'app.main:app', '--port', port], {
    cwd: join(root, 'backend'),
    stdio: 'inherit',
  }),
  spawn('npm run dev', {
    cwd: join(root, 'frontend'),
    stdio: 'inherit',
    shell: true, // npm is a .cmd file on Windows and needs a shell to run
    env: { ...process.env, MEDROUTE_BACKEND: `http://127.0.0.1:${port}` },
  }),
]

let stopping = false
function stopAll(code) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill()
  process.exit(code)
}

for (const child of children) {
  // If either half stops, stop the other too: half a system is more confusing than none.
  child.on('exit', (code) => stopAll(code ?? 0))
  child.on('error', (error) => fail(`Could not start a process: ${error.message}`))
}
process.on('SIGINT', () => stopAll(0))
process.on('SIGTERM', () => stopAll(0))
