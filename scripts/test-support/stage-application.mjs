import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const digest = async file =>
  createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex')

export async function stageApplication(repo, candidate) {
  const git = async args => (await run('git', args, { cwd: repo, maxBuffer: 4 * 1024 * 1024 })).stdout
  const inputs = [
    'src',
    'ai-service/tools',
    'host-inference',
    'build/installer.nsh',
    'package.json',
    'package-lock.json',
    'electron.vite.config.ts',
    'tsconfig.json',
    'postcss.config.js',
    'tailwind.config.js',
    'scripts/windows-backup-build-closure.mjs',
    'scripts/build-macos-runtime.mjs',
    'scripts/build-identity.mjs',
    'scripts/build-inputs.mjs',
    'scripts/launch-local-dam.mjs',
    'scripts/local-dam-launch-command.mjs',
    'scripts/run-electron-builder.mjs',
    'scripts/electron-builder-runner-options.mjs',
    'scripts/native-package-inputs.mjs',
    'pi-runtime/package-lock.json',
    'pi-runtime/worker.mjs',
    'pi-runtime/provider-policy.json',
    'pi-runtime/auth-interaction.mjs',
    'pi-runtime/auth-protocol.json',
    'pi-runtime/openai-chatgpt-auth.mjs',
    'pi-runtime/model-reasoning.mjs',
    'pi-runtime/release.json',
  ]
  const files = (await git(['ls-files', '-cz', '--others', '--exclude-standard', '--', ...inputs]))
    .split('\0')
    .filter(Boolean)
  const inputsHash = createHash('sha256')
  for (const file of files.sort()) {
    const source = join(repo, file)
    const dest = join(candidate, file)
    if ((await fs.realpath(source)) !== source || !(await fs.stat(source)).isFile())
      throw Error('Non-regular build input')
    await fs.mkdir(dirname(dest), { recursive: true })
    await fs.copyFile(source, dest)
    inputsHash.update(file + '\0' + (await digest(dest)))
  }
  await fs.symlink(join(repo, 'node_modules'), join(candidate, 'node_modules'), 'dir')
  return inputsHash.digest('hex')
}
