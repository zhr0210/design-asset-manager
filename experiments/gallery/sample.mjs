import { version } from './sdk.ts'
import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const start = performance.now()
const worker = new Worker(
  `
const {parentPort}=require('node:worker_threads')
const postMessage=data=>parentPort.postMessage(data)
parentPort.on('message',data=>onmessage({data}))
` + readFileSync('plugin.js', 'utf8'),
  { eval: true },
)
try {
  const receive = async () => (await once(worker, 'message', { signal: AbortSignal.timeout(2000) }))[0]
  const manifest = await receive()
  assert.equal(manifest.api, version)
  const refs = ['synthetic-2', 'synthetic-1']
  worker.postMessage({ type: 'selection', sequence: 1, refs })
  assert.deepEqual(await receive(), { type: 'available', sequence: 1, enabled: true })
  worker.postMessage({ type: 'selection', sequence: 1, refs: [] })
  worker.postMessage({ type: 'invoke' })
  assert.deepEqual(await receive(), { type: 'preview', sequence: 1, ref: 'synthetic-2' })
  assert.equal(manifest.panel, 'selection-preview')
  worker.postMessage({ type: 'reread' })
  assert.deepEqual(await receive(), { type: 'snapshot' })
  worker.postMessage({ type: 'selection', sequence: 4, refs: ['latest'] })
  assert.deepEqual(await receive(), { type: 'available', sequence: 4, enabled: true })
  worker.postMessage({ type: 'invoke' })
  assert.deepEqual(await receive(), { type: 'preview', sequence: 4, ref: 'latest' })
  worker.postMessage({ type: 'library', sequence: 5 })
  assert.deepEqual(await receive(), { type: 'available', sequence: 5, enabled: false })
  worker.postMessage({ type: 'selection', sequence: 4, refs })
  worker.postMessage({ type: 'invoke' })
  worker.postMessage({ type: 'reread' })
  assert.deepEqual(await receive(), { type: 'snapshot' })
  console.log(
    JSON.stringify({
      missedRead: true,
      libraryInvalidated: true,
      manifest,
      elapsedMs: performance.now() - start,
    }),
  )
} finally {
  await worker.terminate()
}
