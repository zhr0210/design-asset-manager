import { join } from 'node:path'
import type { AssistantQuant } from '../../src/shared/contracts/assistant.contract'
import type { AssistantBundle } from '../../src/shared/contracts/assistant-models.contract'
import { assistantCatalog, type AssistantDevice } from '../../src/main/assistant/assistant-catalog'
import { verifyLocalSet, type PartConsumer } from '../../src/main/assistant/assistant-files'
export { requestSplash } from '../../src/main/assistant/splash-protocol'

const GiB = 1024 ** 3
export async function inspectInputs(
  device: AssistantDevice,
  quant: AssistantQuant,
  root: string,
  signal: AbortSignal,
  consume?: PartConsumer,
) {
  const { reason, engine, engineVersion, engineRevision, archives, bundles } = assistantCatalog(device)
  const bundle = bundles.find(b => b.quant === quant)
  if (!engine || !bundle) throw Error('ASSISTANT_PLATFORM')
  const binaries = await verifyLocalSet(
    root,
    archives.map(item => ({ ...item, role: 'archive', folder: '' })),
    signal,
    consume,
  )
  return {
    engine,
    engineVersion,
    engineRevision,
    reason,
    bundle,
    archives: archives.map((item, i) => ({ ...item, state: binaries[i].state })),
    files: await verifyLocalSet(root, bundle.files, signal, consume),
  }
}
export function validateLaunch(c: Awaited<ReturnType<typeof inspectInputs>>) {
  if (c.engine !== 'Splash') throw Error('ASSISTANT_SPLASH_ONLY')
  if (c.reason) throw Error(c.reason)
  if (
    c.archives.length !== 1 ||
    c.archives[0]?.state !== 'verified' ||
    c.files.length !== 5 ||
    c.files.some(x => x.state !== 'verified')
  )
    throw Error('ASSISTANT_ARTIFACTS_UNVERIFIED')
}
export function limitsFor(free: number, total: number, disk: number, model: number) {
  if (![free, total, disk, model].every(n => Number.isSafeInteger(n) && n > 0) || free > total)
    throw Error('ASSISTANT_RESOURCE_UNKNOWN')
  if (disk < model + 12 * GiB) throw Error('ASSISTANT_DISK')
  const maxMemory = Math.floor(Math.min(free - 5 * GiB, total * 0.7) / 1024 ** 2) * 1024 ** 2
  if (maxMemory < 10 * GiB) throw Error('ASSISTANT_MEMORY')
  return { maxMemory }
}
export function trialCommands(b: AssistantBundle, limits: { maxMemory: number }, home: string) {
  const [weights, , projector, config] = b.files
  const socket = join(home, 'engine.sock')
  if (!config || config.role !== 'draft-config' || Buffer.byteLength(socket) > 103)
    throw Error('ASSISTANT_TRIAL_FILES')
  return [
    'serve',
    '--offline',
    '--model',
    b.repository + ':' + b.quant,
    '--model-dir',
    join(home, weights.folder, weights.name),
    '--mmproj',
    join(home, projector.name),
    '--draft-model',
    join(home, config.folder),
    '--host',
    'unix:' + socket,
    '--max-concurrent-requests',
    '1',
    '--max-context',
    '8192',
    '--max-cache-disk',
    '0',
    '--max-memory',
    String(limits.maxMemory),
  ]
}
