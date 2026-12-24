import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// The approved native package store uses the same SQLite ABI as the desktop Host.
const electron = createRequire(import.meta.url)('electron')
const root = fileURLToPath(new URL('../', import.meta.url))
const child = spawn(
  electron,
  ['scripts/run-ts-test.mjs', 'scripts/measure-analysis-fields.ts', ...process.argv.slice(2)],
  {
    cwd: root,
    shell: false,
    windowsHide: true,
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  },
)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal))
child.once('close', code => {
  process.exitCode = code ?? 1
})
