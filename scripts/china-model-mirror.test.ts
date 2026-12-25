import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertChinaModelUrl, openChinaMirrorFile, type ChinaMirrorFile } from '../src/main/model-library-workspace/china-model-mirror'

const signal = new AbortController().signal, revision = 'd'.repeat(40)
const file: ChinaMirrorFile = { name: 'model.gguf', bytes: 8, sha256: 'a'.repeat(64), revision,
  downloadUrl: `https://modelscope.cn/api/v1/models/OpenBMB/model/repo?Revision=${revision}&FilePath=model.gguf` }

await test('model downloads refuse Hugging Face, its mirrors and look-alike hosts', () => {
  for (const url of ['https://huggingface.co/Qwen/model', 'https://cas-bridge.xethub.hf.co/object', 'https://hf-mirror.com/api/models/Qwen/model',
    'https://modelscope.cn.evil.example/model', 'http://modelscope.cn/model', 'https://user@modelscope.cn/model'])
    assert.throws(() => assertChinaModelUrl(url), /MODEL_SOURCE_REDIRECT_REJECTED/)
  for (const url of ['https://modelscope.cn/api/v1/models/Qwen/model', 'https://cdn-lfs-cn-1.modelscope.cn/object'])
    assert.doesNotThrow(() => assertChinaModelUrl(url))
})

await test('a redirect to another host never receives a request', async () => {
  const calls: string[] = []
  await assert.rejects(openChinaMirrorFile(file, 0, async url => {
    calls.push(new URL(url).hostname)
    return new Response('', { status: 302, headers: { Location: 'https://huggingface.co/not-approved/model' } })
  }, signal), /MODEL_SOURCE_REDIRECT_REJECTED/)
  assert.deepEqual(calls, ['modelscope.cn'])
})

await test('a resumed download asks for the remaining bytes on every approved hop and sends no credentials', async () => {
  const calls: string[] = []
  const response = await openChinaMirrorFile(file, 7, async (url, options) => {
    calls.push(new URL(url).hostname)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'manual')
    assert.equal(new Headers(options.headers).get('Range'), 'bytes=7-')
    return calls.length === 1 ? new Response('', { status: 302, headers: { Location: 'https://cdn-lfs-cn-1.modelscope.cn/object' } })
      : new Response(new Uint8Array([1]), { status: 206, headers: { 'Content-Range': 'bytes 7-7/8' } })
  }, signal)
  assert.equal(response.status, 206)
  await response.body?.cancel()
  assert.deepEqual(calls, ['modelscope.cn', 'cdn-lfs-cn-1.modelscope.cn'])
})
