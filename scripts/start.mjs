// Starts MedRoute AI as one program and opens it in the browser.
//
//     node scripts/start.mjs        (on Windows: double-click "Start MedRoute.bat")
//
// It takes care of everything a first run needs: creating the Python environment,
// installing packages and building the dashboard. After that it starts in seconds.
// Close the window, or press Ctrl+C, to stop.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const backend = join(root, 'backend')
const frontend = join(root, 'frontend')
const built = join(frontend, 'dist', 'index.html')
const windows = process.platform === 'win32'
const python = windows
  ? join(backend, '.venv', 'Scripts', 'python.exe')
  : join(backend, '.venv', 'bin', 'python')

// Port 8000 is often taken by other software, so MedRoute starts looking at 8700.
const FIRST_PORT = Number(process.env.MEDROUTE_PORT ?? 8700)
if (!Number.isInteger(FIRST_PORT) || FIRST_PORT < 1024 || FIRST_PORT > 65000) {
  process.stderr.write('MEDROUTE_PORT must be a port number between 1024 and 65000.\n')
  process.exit(1)
}
const PORTS_TO_TRY = 10
const STARTUP_LIMIT_MS = 120_000
const openBrowser = !process.argv.includes('--no-browser')

function say(message) {
  process.stdout.write(`${message}\n`)
}

function fail(message) {
  process.stderr.write(`\n${message}\n\n`)
  process.exit(1)
}

/** Runs one command line and waits. npm is a .cmd file on Windows, so it needs a shell. */
function run(title, commandLine, cwd) {
  say(`\n${title}`)
  const result = spawnSync(commandLine, { cwd, stdio: 'inherit', shell: true })
  return !result.error && result.status === 0
}

/** The most recent change to any file under a folder. Tests do not end up in the build. */
function newestChange(folder) {
  let newest = 0
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (/\.test\.tsx?$/.test(entry.name) || entry.name === 'test') continue
    const path = join(folder, entry.name)
    const time = entry.isDirectory() ? newestChange(path) : statSync(path).mtimeMs
    if (time > newest) newest = time
  }
  return newest
}

/** True when the dashboard has never been built, or its source has changed since. */
function dashboardIsStale() {
  if (!existsSync(built)) return true
  const builtAt = statSync(built).mtimeMs
  const folders = [join(frontend, 'src'), join(frontend, 'public')].filter(existsSync)
  const files = ['index.html', 'package.json', 'vite.config.ts']
    .map((name) => join(frontend, name))
    .filter(existsSync)
  return (
    folders.some((folder) => newestChange(folder) > builtAt) ||
    files.some((file) => statSync(file).mtimeMs > builtAt)
  )
}

function prepare() {
  const pythonCheck = existsSync(python)
    ? spawnSync(python, ['--version'], { cwd: backend, stdio: 'ignore' })
    : null
  if (!pythonCheck || pythonCheck.error || pythonCheck.status !== 0) {
    say('First run: setting MedRoute up. This takes a few minutes, once.')
    const setup = spawnSync(process.execPath, [join(root, 'scripts', 'setup.mjs')], { stdio: 'inherit' })
    if (setup.error || setup.status !== 0) {
      fail('Set-up did not finish. Check the messages above, then try again.')
    }
  }
  if (!dashboardIsStale()) return
  // Rebuild changed dashboard sources before starting the backend, so an old bundle
  // cannot silently mask a build failure.
  const tsc = join(frontend, 'node_modules', '.bin', windows ? 'tsc.cmd' : 'tsc')
  const vite = join(frontend, 'node_modules', '.bin', windows ? 'vite.cmd' : 'vite')
  const typescriptEntry = join(frontend, 'node_modules', 'typescript', 'bin', 'tsc')
  const viteEntry = join(frontend, 'node_modules', 'vite', 'bin', 'vite.js')
  const dependenciesPresent = () =>
    existsSync(tsc) && existsSync(vite) && existsSync(typescriptEntry) && existsSync(viteEntry)
  let installed = dependenciesPresent()
  if (!installed) {
    installed = run('Installing dashboard packages...', 'npm install', frontend) && dependenciesPresent()
  }
  if (installed && run('Building the dashboard...', 'npm run build', frontend)) return
  // npm may report success while reusing a damaged node_modules tree. Force it to
  // replace that tree once, then make a clean build attempt.
  if (run('Repairing dashboard packages...', 'npm install --force', frontend) &&
      dependenciesPresent() && run('Building the dashboard...', 'npm run build', frontend)) return
  const quote = (path) => (windows ? `"${path}"` : path)
  if (
    installed &&
    existsSync(tsc) &&
    existsSync(vite) &&
    run('Checking the dashboard...', `${quote(tsc)} -b`, frontend) &&
    run('Building the dashboard...', `${quote(vite)} build`, frontend)
  ) return
  fail(
    installed
      ? 'The dashboard could not be built. The server was not started. Check the build errors above, then run Start MedRoute again.'
      : 'The dashboard packages could not be installed. The server was not started. Check that Node.js and npm are installed, then run Start MedRoute again.',
  )
}

/** What is answering on a port: a MedRoute server, something else, or nothing. */
async function whoIsOn(port) {
  try {
    const reply = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) })
    const body = await reply.json()
    return body?.data?.status === 'ok' && 'hospitals' in body.data ? 'medroute' : 'other'
  } catch {
    return (await portIsFree(port)) ? 'nothing' : 'other'
  }
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => resolve(false))
    probe.once('listening', () => probe.close(() => resolve(true)))
    probe.listen(port, '127.0.0.1')
  })
}

function showInBrowser(url) {
  if (!openBrowser) return
  const [command, args] = windows
    ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]]
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {
    say(`Could not open the browser. Open ${url} yourself.`)
  })
}

async function waitUntilUp(port, server) {
  const deadline = Date.now() + STARTUP_LIMIT_MS
  while (Date.now() < deadline) {
    if (server.exitCode !== null) return false
    if ((await whoIsOn(port)) === 'medroute') return true
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}

async function main() {
  say('\nMedRoute AI')
  prepare()

  let port = FIRST_PORT
  for (; port < FIRST_PORT + PORTS_TO_TRY; port += 1) {
    const occupant = await whoIsOn(port)
    if (occupant === 'medroute') {
      say(`\nMedRoute is already running. Opening http://127.0.0.1:${port}`)
      showInBrowser(`http://127.0.0.1:${port}`)
      return
    }
    if (occupant === 'nothing') break
    say(`Port ${port} is in use by another program, trying the next one.`)
  }
  if (port === FIRST_PORT + PORTS_TO_TRY) {
    fail(`No free port between ${FIRST_PORT} and ${port - 1}. Close some programs and try again.`)
  }

  say('\nStarting the server (loading the city and the models)...')
  const server = spawn(python, ['-m', 'uvicorn', 'app.main:app', '--port', String(port), '--log-level', 'warning'], {
    cwd: backend,
    stdio: 'inherit',
  })
  const stop = () => {
    server.kill()
    process.exit(0)
  }
  // SIGHUP is what closing the window sends; SIGBREAK is Ctrl+Break on Windows.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, stop)
  server.on('error', (error) => fail(`The server could not start: ${error.message}`))
  server.on('exit', (code) => {
    say('\nMedRoute has stopped.')
    process.exit(code ?? 0)
  })

  if (!(await waitUntilUp(port, server))) {
    server.kill()
    fail('The server did not come up. Check the messages above.')
  }
  const url = `http://127.0.0.1:${port}`
  say(`\n  MedRoute AI is running:  ${url}\n`)
  say('  Keep this window open while you use it.')
  say('  To stop, close this window or press Ctrl+C.\n')
  showInBrowser(url)
}

await main()
