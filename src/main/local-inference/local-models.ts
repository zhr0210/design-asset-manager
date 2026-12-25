import { createHash } from 'node:crypto'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import type { GatewayConfig } from '../../../host-inference/gateway.mjs'

export interface LocalModelFile { name: string; bytes: number; sha256: string; repository: string; revision: string }

/** Pinned on ModelScope. Both models are Apache-2.0 and run on one llama.cpp build. */
export const LOCAL_MODEL_FILES = [
  { name: 'MiniCPM-V-4_7-1B-Q8_0.gguf', bytes: 1081517920, sha256: '32322779352e9c6e7b9748ecbf62c9b8a6570bb8630fa4dddb9d0394528ea7fa',
    repository: 'OpenBMB/MiniCPM-V-4.7-1B-gguf', revision: '09e8653c42269381b9c5a3921dac6ec72585e230' },
  { name: 'mmproj-model-f16.gguf', bytes: 1110117984, sha256: 'fb9cc047a3cdad5317fd8433a4aeda2d22f00f02ca4bd93b34ad84165b25a900',
    repository: 'OpenBMB/MiniCPM-V-4.7-1B-gguf', revision: '1a59d59ef7feb3a642a0133d495fd7b0480c6a3d' },
  { name: 'embeddinggemma-2-Q8_0.gguf', bytes: 309855456, sha256: '2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135',
    repository: 'ggml-org/embeddinggemma-2-GGUF', revision: '5ad9578640eeb5229d2b761af891a977c92e88ae' },
  { name: 'mmproj-embeddinggemma-2-Q8_0.gguf', bytes: 554821056, sha256: '0531309472a6bc6f4b146c3736eee7795ec9db1903c25490d3c937490cef6dd8',
    repository: 'ggml-org/embeddinggemma-2-GGUF', revision: 'ccfaaf482db54c98ba5a8ede1f02a206757a5c6c' },
] as const satisfies readonly LocalModelFile[]

const GiB = 1024 ** 3
// A model left behind by a crash gives its memory back by itself. The gateway normally stops it long before.
const common = ['--ctx-size', '8192', '--parallel', '1', '--gpu-layers', 'all', '--no-webui', '--offline', '--sleep-idle-seconds', '3600']
const analysisArgs = ['--jinja', '--reasoning', 'off', '--cache-ram', '0', ...common]
// 252 to 280 picture tokens is what the original encoder uses; smaller pictures otherwise land in a different place.
const embeddingArgs = ['--embedding', '--batch-size', '8192', '--ubatch-size', '8192', '--image-min-tokens', '252', '--image-max-tokens', '280', ...common]

/** Name of the copy this computer makes of the MiniCPM picture encoder, see half-floats.ts. */
export const HALF_FLOATS_FILE = 'mmproj-model-f16.half.gguf'

/**
 * `processor` is for graphics hardware that cannot run the picture encoder, such as a virtual Mac. What such a card does
 * support makes everything slower still, so nothing is given to it. The processor needs the copy in the other number format.
 */
export function localModels(d: { executable: string; engine: string; folder: string; processor: boolean }): GatewayConfig['models'] {
  // Both models may work at once. With a thread for every core each, they wait for one another and take ten times as long.
  // Not part of the fingerprint: another number of cores is still the same model, and its search index stays valid.
  const threads = String(Math.max(1, availableParallelism() >> 1))
  const model = (options: string[], weights: LocalModelFile, projector: LocalModelFile, copy?: string) => {
    const args = d.processor ? [...options, '--device', 'none', '--no-mmproj-offload'] : options
    return {
      command: [d.executable, '--model', join(d.folder, weights.name), '--mmproj', join(d.folder, copy ?? projector.name), '--host', '{socket}', ...args, ...(d.processor ? ['--threads', threads] : [])],
      fingerprint: createHash('sha256').update(JSON.stringify([d.engine, weights.sha256, projector.sha256, args, ...(copy ? [copy] : [])])).digest('hex'),
      parallel: 1, startSeconds: 180, maxImages: 1,
    }
  }
  const [mini, miniVision, gemma, gemmaVision] = LOCAL_MODEL_FILES
  return {
    analysis: { name: 'minicpm-v-4.7-1b', memoryBytes: 3 * GiB, idleSeconds: 600, ...model(analysisArgs, mini, miniVision, d.processor ? HALF_FLOATS_FILE : undefined) },
    embeddings: { name: 'embeddinggemma-2', transport: 'http', memoryBytes: 2 * GiB, idleSeconds: 1800, ...model(embeddingArgs, gemma, gemmaVision) },
  }
}
