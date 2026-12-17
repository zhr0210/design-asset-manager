import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { mkdtemp, rm, copyFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { Infer } from './host.ts'
import { localSplash } from '../../src/main/assistant/splash-runtime'
import { capability } from '../../src/main/assistant/assistant-model'
import { createLocalAiDeviceSampler } from '../../src/main/local-ai-resources/device-sampler'
import { createVisualAdmission } from '../../src/main/visual-ai/visual-admission'
import { gemmaSession } from './gemma-session.ts'
const profile = join(homedir(), 'Library/Application Support/DAM-Mac')

const jpeg = (png: string) =>
  sharp(Buffer.from(png, 'base64')).resize({ width: 640, withoutEnlargement: true }).jpeg().toBuffer()
const sampler = createLocalAiDeviceSampler()
const admission = createVisualAdmission({ memory: sampler.memory, devices: sampler.read })
export function createLocalGemmaSession(dir?: string, signal?: AbortSignal) {
  return gemmaSession(dir, admission, () => sampler.refresh(), jpeg, signal)
}
function qualifiedRuntime(directory: string) {
  const runtime = localSplash(directory)
  return runtime &&
    capability(process.platform, runtime).ready &&
    runtime.repository.includes('Qwen4-35B-A3B')
    ? runtime
    : undefined
}
export function assistantLimit(directory = profile) {
  return Math.min(2, qualifiedRuntime(directory)?.maxImages ?? 0)
}
export const infer: Infer = async (images, question, stop, onProgress) => {
  onProgress?.({ stage: 'admitting' })
  const home = await mkdtemp(join(tmpdir(), 'dam-vision-'))
  const signal = AbortSignal.any([stop, AbortSignal.timeout(300000)])
  try {
    for (const file of ['splash-vision-v1.json', 'splash-preparation-v1.json']) {
      try {
        await copyFile(join(profile, file), join(home, file))
      } catch (e) {
        if (file.startsWith('splash-vision')) throw e
      }
    }
    const runtime = qualifiedRuntime(home)
    if (!runtime || images.length > runtime.maxImages) throw Error('NO_MODEL')
    const bytes = await Promise.all(images.map((a) => jpeg(a.png)))
    await sampler.refresh()
    const permit = admission.reserveModel('assistant', runtime.cost, signal)
    let output = ''
    onProgress?.({ stage: 'loading' })
    await runtime.run(
      { question, images: bytes },
      {
        signal,
        closed: () => permit.release(),
        loaded: () => {
          permit.setPhase('executing')
          onProgress?.({ stage: 'generating' })
        },
        delta: async (text) => {
          signal.throwIfAborted()
          output += text
          onProgress?.({ stage: 'generating', partialText: output })
        },
      },
    )
    if (!output.trim()) throw Error('EMPTY')
    return output
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

import { miniCpmSession } from './minicpm-session.ts'
export function createTagSession() {
  return miniCpmSession(admission, async () => {
    await sampler.refresh()
    if (!sampler.read().some((d) => d.id === '0:METAL' && d.state === 'known' && d.topology === 'shared'))
      throw Error('METAL')
  })
}

export { tagModel } from './minicpm-session.ts'
