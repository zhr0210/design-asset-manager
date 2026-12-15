import { app } from 'electron'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'

export function controlledAssistant(compose, options) {
  if (
    app.isPackaged ||
    !process.argv.includes('--dam-active-library-synthetic-e2e') ||
    !process.env.DAM_ACTIVE_LIBRARY_SYNTHETIC_E2E
  )
    throw Error('TEST_BUILD_ONLY')
  const log = entry =>
    appendFileSync(join(app.getPath('userData'), 'assistant-test-events.jsonl'), JSON.stringify(entry) + '\n')
  const controlled = {
    repository: 'unsloth/Qwen4-35B-A3B-GGUF',
    engine: process.platform === 'darwin' ? 'Splash' : 'Strata',
    quant: 'UD-IQ3_XXS',
    fingerprint: 'b'.repeat(64),
    controlled: true,
    maxImages: 2,
    tools: true,
    cost: { ramBytes: 8 * 1024 ** 2, gpuBytes: {} },
    async run({ images, question }, { signal, loaded, closed, delta }) {
      try {
        const order = []
        for (const bytes of images) {
          const [r, , b] = await sharp(bytes).resize(1, 1).removeAlpha().raw().toBuffer()
          order.push(r > b ? '暖色' : '冷色')
        }
        log({ event: 'started', order })
        const gate = join(app.getPath('userData'), 'assistant-load-gate')
        while (existsSync(gate)) await delay(25, undefined, { signal })
        loaded()
        await delta('合成对照，图一为' + order[0])
        if (question.startsWith('停在这里')) {
          await new Promise(resolve => {
            if (signal.aborted) return resolve()
            signal.addEventListener('abort', resolve, { once: true })
          })
          await delay(70)
          try {
            await delta('撤销后到达的文本')
            log({ event: 'late-visible' })
          } catch {
            log({ event: 'late-refused' })
          }
          return []
        }
        await delta('，图二为' + order[1] + '。')
        return [
          { kind: 'compare', index: 1, other: 2 },
          { kind: 'draft', index: 2, field: 'prompt', text: order[1] + '的错层几何封面' },
        ]
      } finally {
        log({ event: 'closed' })
        closed()
      }
    },
  }
  return compose({ ...options, runtime: () => controlled })
}
