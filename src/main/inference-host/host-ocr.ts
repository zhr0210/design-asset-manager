import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { INFERENCE_HOST_ID } from '../../shared/contracts/inference-host.contract'
import { MAX_VISION_RESPONSE_BYTES } from '../visual-ai/openai-vision.provider'
import { compactTextView, miniCpmInstruction, orientTextView } from '../background-analysis/minicpm'
import type { OcrRuntime, OcrRuntimeHandle } from '../ocr/ocr-runtime'
import type { InferenceHost } from './inference-host'

const RECIPE = 'host-text-v1'
const schema = {
  type: 'object', additionalProperties: false, required: ['text'],
  properties: { text: { type: 'object', additionalProperties: false, required: ['state', 'text'],
    properties: { state: { type: 'string', enum: ['read', 'empty'] }, text: { type: 'string', maxLength: 12000 } } } },
}

/** Small models sometimes repeat one line until they run out of room. Keep the first few copies. */
function lines(text: string) {
  const kept: string[] = []
  for (const line of text.replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean)) {
    const last = kept.slice(-3)
    if (last.length === 3 && last.every(l => l === line)) continue
    kept.push(line.slice(0, 2000))
    if (kept.length === 500) break
  }
  return kept
}

/** Decoding and sending one picture; the reading happens on the host. */
export const HOST_OCR_RESERVE_BYTES = 160 * 1024 ** 2

export function createHostOcr(host: Pick<InferenceHost, 'model' | 'readiness' | 'call'>): { current(): OcrRuntimeHandle | null; reason(): string } {
  return {
    reason: () => host.readiness('analysis').reason,
    current() {
      const model = host.model('analysis')
      if (!model || !host.readiness('analysis').ready) return null
      return {
        label: model.name,
        fingerprint: createHash('sha256').update(JSON.stringify([RECIPE, model.fingerprint])).digest('hex'),
        remote: { backendId: INFERENCE_HOST_ID, recipe: RECIPE, reserveBytes: HOST_OCR_RESERVE_BYTES },
        async run(preview, signal) {
          const started = performance.now(), source = Buffer.from(preview)
          const { width, height } = await sharp(source).metadata()
          const fitted = await sharp(source).flatten({ background: '#ffffff' }).toColourspace('srgb')
            .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
          const view = await orientTextView(fitted) ?? await compactTextView(fitted) ?? fitted
          const image = await sharp(view).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer()
          signal.throwIfAborted()
          const answer = await host.call('analysis', '/v1/chat/completions', {
            temperature: 0, max_tokens: 2048, stream: false,
            messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image.toString('base64') } },
              { type: 'text', text: miniCpmInstruction(['text']) }] }],
            response_format: { type: 'json_object', schema },
          }, signal, async response => {
            const body = await response.text()
            if (body.length > MAX_VISION_RESPONSE_BYTES) throw Error('OCR_RESULT_INVALID')
            return JSON.parse(body)
          })
          const choice = answer?.choices?.[0]
          if (choice?.finish_reason !== 'stop') throw Error('OCR_RESULT_INCOMPLETE')
          const { text } = JSON.parse(choice.message.content)
          if (!text || !['read', 'empty'].includes(text.state) || typeof text.text !== 'string') throw Error('OCR_RESULT_INVALID')
          return { engine: 'vision-model', version: model.name, recipe: RECIPE, modelSha256: model.fingerprint, width: width!, height: height!,
            elapsedMs: performance.now() - started, blocks: text.state === 'empty' ? [] : lines(text.text).map(line => ({ text: line })) }
        },
      }
    },
  }
}

/** A local OCR environment the owner set up gives positions, so it goes first. The owner's host covers everything else. */
export function routeOcr(local: OcrRuntime, host: ReturnType<typeof createHostOcr>): OcrRuntime {
  return {
    ...local,
    current: async () => await local.current() ?? host.current(),
    unavailabilityReason: () => host.reason(),
  }
}
