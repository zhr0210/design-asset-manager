import { join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { mkdtemp, rm, copyFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { Infer } from './host.ts'
import { localSplash } from '../../src/main/assistant/splash-runtime'
import { capability } from '../../src/main/assistant/assistant-model'
import { createLocalAiDeviceSampler } from '../../src/main/local-ai-resources/device-sampler'
import { createVisualAdmission } from '../../src/main/visual-ai/visual-admission'
import { packages, prepareFiles } from '../../scripts/test-support/retrieval-packages'
import { runEncoder, type ProbeRequest } from '../../scripts/test-support/encoder-process'
import { cosine } from '../../src/main/retrieval-workspace/ranking'
const profile = join(homedir(), 'Library/Application Support/DAM-Mac')
const root = join(homedir(), 'Models/DAM')
const jpeg = (png: string) =>
  sharp(Buffer.from(png, 'base64')).resize({ width: 640, withoutEnlargement: true }).jpeg().toBuffer()
const sampler = createLocalAiDeviceSampler()
const admission = createVisualAdmission({ memory: sampler.memory, devices: sampler.read })
export async function gemma(images: string[], queries: string[], signal = AbortSignal.timeout(240000)) {
  const home = await mkdtemp(join(tmpdir(), 'dam-gemma-'))
  try {
    const directory = join(home, 'model'),
      spec = packages.gemma
    await prepareFiles(spec.files, join(root, 'google/embeddinggemma-2'), directory, signal)
    const python = join(root, 'engines/gemma2/bin/python')
    const requests: ProbeRequest[] = []
    const photos = await Promise.all(images.map(async (png) => (await jpeg(png)).toString('base64')))
    for (let i = 0; i < photos.length; i += 4)
      requests.push({ kind: 'images', images: photos.slice(i, i + 4) })
    for (let i = 0; i < queries.length; i += 4)
      requests.push({ kind: 'texts', texts: queries.slice(i, i + 4) })
    await sampler.refresh()
    const { responses, ...metrics } = await runEncoder(
      { home, directory, python, signal, runner: resolve('../..', spec.runner), admission },
      requests,
    )
    const vectors = responses.flat()
    return {
      model: spec.repository,
      revision: spec.revision,
      metrics,
      scores: vectors
        .slice(images.length)
        .map((q) => vectors.slice(0, images.length).map((v) => cosine(q, v))),
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
export function assistantLimit(directory = profile) {
  const runtime = localSplash(directory)
  return runtime &&
    capability(process.platform, runtime).ready &&
    runtime.repository.includes('Qwen4-35B-A3B')
    ? Math.min(2, runtime.maxImages)
    : 0
}
export const infer: Infer = async (images, question, stop) => {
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
    const runtime = localSplash(home)
    if (
      !runtime ||
      !capability(process.platform, runtime).ready ||
      !runtime.repository.includes('Qwen4-35B-A3B') ||
      images.length > runtime.maxImages
    )
      throw Error('NO_MODEL')
    const bytes = await Promise.all(images.map((a) => jpeg(a.png)))
    await sampler.refresh()
    const permit = admission.reserveModel('assistant', runtime.cost, signal)
    let output = ''
    await runtime.run(
      { question, images: bytes },
      {
        signal,
        closed: () => permit.release(),
        loaded: () => permit.setPhase('executing'),
        delta: async (text) => {
          signal.throwIfAborted()
          output += text
        },
      },
    )
    if (!output.trim()) throw Error('EMPTY')
    return output
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
