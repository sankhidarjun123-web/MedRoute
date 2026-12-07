// One-time set-up: creates the Python environment and installs both halves' dependencies.
//
//     node scripts/setup.mjs
//
// Needs Python 3.11 or newer and Node.js 20 or newer (npm is included with Node.js).
import { spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const windows = process.platform === 'win32'
const backend = join(root, 'backend')
const venvPython = windows
  ? join(backend, '.venv', 'Scripts', 'python.exe')
  : join(backend, '.venv', 'bin', 'python')

function run(title, command, args, cwd) {
  process.stdout.write(`\n${title}\n`)
  // npm is a .cmd file on Windows and only runs through a shell; the rest are programs.
  const result = command === 'npm'
    ? spawnSync([command, ...args].join(' '), { cwd, stdio: 'inherit', shell: true })
    : spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.error || result.status !== 0) {
    const reason = result.error ? result.error.message : `exit code ${result.status}`
    process.stderr.write(`\nSet-up stopped: "${command} ${args.join(' ')}" failed (${reason}).\n`)
    process.exit(1)
  }
}

function pythonWorks() {
  if (!existsSync(venvPython)) return false
  const result = spawnSync(venvPython, ['--version'], { cwd: backend, stdio: 'ignore' })
  return !result.error && result.status === 0
}

if (!pythonWorks()) {
  // Recreate stale environments whose base Python was moved or uninstalled.
  if (existsSync(join(backend, '.venv'))) rmSync(join(backend, '.venv'), { recursive: true, force: true })
  // Prefer Python 3.13, then use a suitable Python available on PATH.
  const candidates = windows
    ? [['py', ['-3.13']], ['py', ['-3']], ['python', []]]
    : [['python3.13', []], ['python3', []], ['python', []]]
  let created = false
  for (const [command, prefixArgs] of candidates) {
    const version = spawnSync(command, [...prefixArgs, '--version'], { cwd: backend, stdio: 'ignore' })
    if (version.error || version.status !== 0) continue
    const result = spawnSync(command, [...prefixArgs, '-m', 'venv', '.venv'], { cwd: backend, stdio: 'inherit' })
    if (!result.error && result.status === 0) {
      created = true
      break
    }
  }
  if (!created) {
    process.stderr.write('\nSet-up stopped: Python 3.11 or newer was not found. Install Python 3.13 or add it to PATH.\n')
    process.exit(1)
  }
}
run('Installing Python packages (a few minutes the first time)...', venvPython, [
  '-m', 'pip', 'install', '--quiet', '-r', 'requirements-dev.txt',
], backend)
const frontend = join(root, 'frontend')
run('Installing dashboard packages...', 'npm', ['install'], frontend)

process.stdout.write('\nReady. Start MedRoute AI with:\n\n    node scripts/start.mjs\n\n')
