import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { windowsBackupBuildClosure } from './windows-backup-build-closure.mjs'

export const BUILD_IDENTITY_FILE = 'src/shared/build-identity.generated.ts'
const sourceFile = /\.(ts|tsx|css|js|mjs|cjs|json|cpp|c|cs|swift|py)$/
const fixed = ['package.json', 'package-lock.json', 'electron.vite.config.ts', 'build/installer.nsh', 'host-inference/gateway.mjs',
  'scripts/build-identity.mjs', 'scripts/build-inputs.mjs', 'scripts/windows-backup-build-closure.mjs', 'scripts/launch-local-dam.mjs', 'scripts/local-dam-launch-command.mjs',
  'scripts/run-electron-builder.mjs', 'scripts/electron-builder-runner-options.mjs', 'scripts/native-package-inputs.mjs',
  'pi-runtime/worker.mjs', 'pi-runtime/provider-policy.json', 'pi-runtime/auth-interaction.mjs', 'pi-runtime/openai-chatgpt-auth.mjs', 'pi-runtime/model-reasoning.mjs', 'pi-runtime/release.json']
/** Built on this Mac from sources that are listed themselves. */
export const MACOS_BUILT_INPUTS = ['build/macos-runtime/owned-memory', 'build/macos-runtime/video']

/** SHA-256 of every file the product is built from. The build identity and the source export must agree on this list. */
export async function buildInputHashes(root = process.cwd()) {
  const files = {}
  const add = async name => { files[name] = createHash('sha256').update(await fs.readFile(path.join(root, name))).digest('hex') }
  const walk = async directory => {
    for (const entry of await fs.readdir(path.join(root, directory), { withFileTypes: true })) {
      const name = path.posix.join(directory, entry.name)
      if (entry.isSymbolicLink()) throw Error('BUILD_SOURCE_SYMLINK')
      if (entry.isDirectory()) await walk(name)
      else if (entry.isFile() && name !== BUILD_IDENTITY_FILE && sourceFile.test(name)) await add(name)
    }
  }
  await walk('src')
  await walk('ai-service/tools')
  for (const name of fixed) await add(name)
  if (process.platform === 'darwin') for (const name of ['scripts/build-macos-runtime.mjs', ...MACOS_BUILT_INPUTS]) await add(name)
  if (process.platform === 'win32') Object.assign(files, (await windowsBackupBuildClosure(root)).files)
  return files
}

export const buildInputDigest = files =>
  createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))))).digest('hex')
