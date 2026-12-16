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
  assert.equal(manifest.api, '0.1-experimental')
  const refs = ['synthetic-2', 'synthetic-1']
  worker.postMessage({ type: 'selection', sequence: 1, refs })
  assert.deepEqual(await receive(), { type: 'available', sequence: 1, enabled: true })
  worker.postMessage({ type: 'selection', sequence: 1, refs: [] })
  worker.postMessage({ type: 'invoke' })
  assert.deepEqual(await receive(), { type: 'preview', sequence: 1, ref: 'synthetic-2' })
  console.log(JSON.stringify({ manifest, elapsedMs: performance.now() - start }))
} finally {
  await worker.terminate()
}
