import { randomBytes, createHash } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { profiles } from '../../scripts/test-support/analysis-gguf'
import { prepareFiles } from '../../scripts/test-support/retrieval-packages'
import { miniCpmEngine } from '../../src/main/services/ai-runtime/managed-gguf-packages'
import type { VisualAdmission } from '../../src/main/visual-ai/visual-admission'
import type { TagResult } from './sdk.ts'
import budgetConfig from './tag-budget.json' with { type: 'json' }
import { maxTagCount } from './sdk.ts'
export const tagModel = 'MiniCPM-V 4.7 1B · Q4_K_M'
const generic = new Set([
  '背景',
  '图片',
  '文字',
  '标签',
  '构图',
  '主题',
  '主题元素',
  '元素',
  '画面',
  '无',
  '色彩',
  '设计',
  '图像',
])
const prompt =
  '为设计师检索素材提取8个简体中文短标签（每词2到8字）。描述看得见的主体物件、局部细节、材质纹理、具体色调与氛围、光影效果、构图方式和主题元素。使用具体名词或形容词短语，不要照抄图中文字或数字，不猜气味用途，不重复，不用背景、图片等空泛词。纯色空白返回空数组。仅输出中文JSON。'
const schema = {
  type: 'object',
  required: ['tags'],
  additionalProperties: false,
  properties: {
    tags: {
      type: 'array',
      minItems: 0,
      maxItems: maxTagCount,
      items: { type: 'string', minLength: 1, maxLength: 8, pattern: '^[一-鿿]{1,8}$' },
    },
  },
}
const validTag = new RegExp(schema.properties.tags.items.pattern)
type Observe = (raw: string) => void
export function parseTags(payload: unknown, elapsedMs: number, observe?: Observe): TagResult {
  const choice = (payload as { choices?: { finish_reason: string; message?: { content: string } }[] })
    ?.choices?.[0]
  if (typeof choice?.message?.content === 'string') observe?.(choice.message.content)
  if (choice?.finish_reason === 'length') throw Error('TRUNCATED')
  const raw = choice?.message?.content
  if (choice?.finish_reason !== 'stop' || typeof raw !== 'string') throw Error('FORMAT')
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    throw Error('FORMAT')
  }
  if (
    !Array.isArray(value?.tags) ||
    Object.keys(value).length !== 1 ||
    value.tags.length > schema.properties.tags.maxItems
  )
    throw Error('FORMAT')
  const tags = new Set<string>()
  for (const word of value.tags) {
    if (typeof word !== 'string' || !validTag.test(word)) throw Error('FORMAT')
    tags.add(word)
  }
  return { tags: [...tags], model: tagModel, elapsedMs, rawLength: raw.length, formatValid: true }
}
type Worker = {
  exited: Promise<void>
  close: () => Promise<void>
  invoke: (png: string, budget: number, signal: AbortSignal) => Promise<unknown>
}
export function tagQueue(start: (signal: AbortSignal) => Promise<Worker>) {
  const shutdown = new AbortController()
  let tail = Promise.resolve(),
    worker: Worker | undefined,
    closing: Promise<void> | undefined,
    release = Promise.resolve()
  function retire(w: Worker) {
    if (worker === w) {
      worker = undefined
      release = w.close()
      void release.catch(() => {})
    }
    return release
  }
  function run(
    png: string | undefined,
    request: AbortSignal,
    budget = budgetConfig.maxTokens,
    observe?: Observe,
  ) {
    const signal = AbortSignal.any([request, shutdown.signal, AbortSignal.timeout(120000)])
    const operation = tail.then(async () => {
      await release
      signal.throwIfAborted()
      if (!worker) {
        const w = await start(signal)
        worker = w
        void w.exited.then(() => {
          void retire(w)
        })
      }
      const active = worker
      try {
        signal.throwIfAborted()
        if (png === undefined) return
        const t = performance.now()
        const result = await active.invoke(png, budget, signal)
        signal.throwIfAborted()
        const parsed = parseTags(result, Math.round(performance.now() - t), observe)
        const { channels } = await sharp(Buffer.from(png, 'base64')).stats()
        signal.throwIfAborted()
        return {
          ...parsed,
          elapsedMs: Math.round(performance.now() - t),
          tags: channels.every((c) => c.max === c.min) ? [] : parsed.tags.filter((tag) => !generic.has(tag)),
        }
      } catch (error) {
        if (!(error instanceof Error && ['FORMAT', 'TRUNCATED'].includes(error.message))) await retire(active)
        throw error
      }
    })
    tail = operation.then(
      () => {},
      () => {},
    )
    return operation
  }
  return {
    warm: () => run(undefined, shutdown.signal),
    infer: async (png: string, signal: AbortSignal, budget?: number, observe?: Observe) => {
      return (await run(png, signal, budget, observe))!
    },
    close() {
      shutdown.abort()
      return (closing ??= tail.then(() => (worker ? retire(worker) : release)))
    },
  }
}
export function miniCpmSession(admission: VisualAdmission, refresh: () => Promise<void>) {
  return tagQueue(async (signal) => {
    await refresh()
    const resident = admission.reserveModel('gallery-tags', { ramBytes: 6 * 1024 ** 3, gpuBytes: {} }, signal)
    let home: string | undefined, terminate: (() => Promise<void>) | undefined
    async function close() {
      try {
        await terminate?.()
      } finally {
        resident.release()
        if (home) await rm(home, { recursive: true, force: true })
      }
    }
    try {
      home = await mkdtemp(join(tmpdir(), 'dam-gallery-tags-'))
      const root = join(homedir(), 'Models/DAM')
      const archive = miniCpmEngine().files[0]
      const data = await readFile(join(root, 'engines', archive.name), { signal })
      if (data.length !== archive.bytes || createHash('sha256').update(data).digest('hex') !== archive.sha256)
        throw Error('DIGEST')
      await writeFile(join(home, 'engine.tar.gz'), data)
      signal.throwIfAborted()
      await promisify(execFile)('/usr/bin/tar', ['-xzf', 'engine.tar.gz'], { cwd: home })
      signal.throwIfAborted()
      const model = join(home, 'model')
      await prepareFiles(profiles.q4, join(root, 'OpenBMB/MiniCPM-V-4.7-1B-gguf'), model, signal)
      const key = randomBytes(32).toString('hex')
      await writeFile(join(home, 'key'), key, { mode: 0o600 })
      signal.throwIfAborted()
      const engine = join(home, 'llama-b13360')
      const child = spawn(
        join(engine, 'llama-server'),
        [
          '--model',
          join(model, profiles.q4[0].name),
          '--mmproj',
          join(model, profiles.q4[1].name),
          '--alias',
          'gallery-tags',
          '--host',
          '127.0.0.1',
          '--port',
          '0',
          '--api-key-file',
          join(home, 'key'),
          '--no-webui',
          '--offline',
          '--reasoning',
          'off',
          '-ngl',
          '99',
          '--fit',
          'off',
          '--parallel',
          '1',
          '--ctx-size',
          '2048',
          '--batch-size',
          '256',
          '--ubatch-size',
          '128',
          '-t',
          '2',
          '--threads-batch',
          '2',
          '--image-max-tokens',
          '256',
          '--no-cache-prompt',
          '--cache-ram',
          '0',
          '--no-context-shift',
          '--sleep-idle-seconds',
          '-1',
        ],
        { cwd: engine, env: { PATH: engine, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] },
      )
      const dead = new AbortController()
      const exited = new Promise<void>((done) => {
        child.once('error', () => dead.abort())
        child.once('close', () => {
          dead.abort()
          done()
        })
      })
      terminate = async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill()
        const force = setTimeout(() => child.kill('SIGKILL'), 2500)
        try {
          await exited
        } finally {
          clearTimeout(force)
        }
      }
      let port = ''
      for (const stream of [child.stdout, child.stderr]) {
        let buffer = ''
        stream.on('data', (chunk) => {
          if (port) return
          buffer = (buffer + chunk).slice(-8192)
          port =
            buffer.match(
              /(?:listening (?:on|at) http:\/\/127\.0\.0\.1:|hostname: 127\.0\.0\.1, port: )(\d{1,5})\D/,
            )?.[1] ?? ''
        })
      }
      const loading = AbortSignal.any([signal, dead.signal])
      while (!port) await delay(50, undefined, { signal: loading })
      const url = 'http://127.0.0.1:' + port
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
      for (;;) {
        const response = await fetch(url + '/health', { signal: loading, redirect: 'error' })
        await response.body?.cancel()
        if (response.ok) break
        if (response.status !== 503) throw Error('LOAD')
        await delay(100, undefined, { signal: loading })
      }
      const identity = await fetch(url + '/v1/models', { headers, signal: loading, redirect: 'error' })
      if (!identity.ok || !(await identity.json()).data?.some((m: { id: string }) => m.id === 'gallery-tags'))
        throw Error('MODEL')
      resident.setPhase('idle')
      return {
        close,
        exited,
        async invoke(png, budget, request) {
          const signal = AbortSignal.any([request, dead.signal])
          await refresh()
          const permit = await admission.reserveManagedProbe(signal)
          try {
            resident.setPhase('executing')
            const jpeg = await sharp(Buffer.from(png, 'base64'))
              .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
              .jpeg({ quality: 88 })
              .toBuffer()
            const response = await fetch(url + '/v1/chat/completions', {
              method: 'POST',
              signal,
              redirect: 'error',
              headers,
              body: JSON.stringify({
                model: 'gallery-tags',
                temperature: 0,
                stream: false,
                max_tokens: budget,
                response_format: { type: 'json_object', schema },
                messages: [
                  { role: 'system', content: '标签必须全部为中文。纯色空白图片输出{"tags":[]}' },
                  {
                    role: 'user',
                    content: [
                      {
                        type: 'image_url',
                        image_url: { url: 'data:image/jpeg;base64,' + jpeg.toString('base64') },
                      },
                      { type: 'text', text: prompt },
                    ],
                  },
                ],
              }),
            })
            if (!response.ok) throw Error('INFERENCE')
            return await response.json()
          } catch (error) {
            await terminate?.()
            throw error
          } finally {
            permit.release()
            if (!dead.signal.aborted) resident.setPhase('idle')
          }
        },
      }
    } catch (error) {
      await close()
      throw error
    }
  })
}
