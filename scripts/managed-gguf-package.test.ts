import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { createManagedGgufPackages, miniCpmEngine, nativeEngineOptions } from '../src/main/services/ai-runtime/managed-gguf-packages'

await test('fixed native package acquisition refuses false bytes and never publishes an executable or readiness', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dam-native-package-negative-'))
  const database = new Database(path.join(root, 'app.sqlite'))
  const variant = process.platform === 'darwin' ? `macos-${process.arch}` as 'macos-arm64' | 'macos-x64' : 'cpu'
  const name = process.platform === 'darwin' ? `llama-b11429-bin-macos-${process.arch}.tar.gz` : 'llama-b11429-bin-win-cpu-x64.zip'
  const packages = createManagedGgufPackages({ root: path.join(root, 'owned'), database,
    fetch: async (url, options) => {
      assert.equal(url, 'https://github.com/ggml-org/llama.cpp/releases/download/b11429/' + name)
      assert.equal(options.credentials, 'omit')
      return new Response('untrusted-bytes', { headers: { 'content-length': '15' } })
    }, changed() {} })
  try {
    await assert.rejects(packages.prepare(variant, new AbortController().signal), /MODEL_TRANSFER_LENGTH_REJECTED/)
    assert.equal(packages.status().state, 'failed')
    assert.equal(packages.status().installed.length, 0)
    assert.equal(packages.status().release, 'b11429')
  } finally {
    database.close()
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(root).startsWith('dam-native-package-negative-'))
    await fs.rm(root, { recursive: true, force: true })
  }
})

await test('MiniCPM probe pins its separate projector-capable build without switching the installed engine', async () => {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    assert.throws(miniCpmEngine, /PLATFORM_UNSUPPORTED/)
    return
  }
  const archive = miniCpmEngine()
  assert.equal(archive.release, 'b13360')
  assert.equal(archive.files[0].sha256, '489781cbc058763ee5f2b1ff5803c97df63a2d2f513cd7be48cd2366910901ba')
  assert.equal(archive.downloadBytes, 17622604)
  assert.deepEqual(nativeEngineOptions().map(x => x.release), ['b11429'])
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dam-minicpm-engine-'))
  const database = new Database(':memory:')
  const requests: string[] = []
  try {
    const packages = createManagedGgufPackages({root:path.join(root,'owned'), database, miniCpmProbe:true, changed() {},
      fetch: async url => {
        requests.push(url)
        return new Response('invalid', {headers:{'content-length':'7'}})
      }})
    await assert.rejects(packages.prepare('macos-arm64',new AbortController().signal),/MODEL_TRANSFER_LENGTH_REJECTED/)
    assert.deepEqual(requests,['https://github.com/ggml-org/llama.cpp/releases/download/b13360/llama-b13360-bin-macos-arm64.tar.gz'])
    assert.deepEqual(packages.status().installed,[])
    assert.equal(packages.status().release,'b13360')
    // A package that does not verify can be forgotten, leaving only the store itself.
    assert.equal((await fs.readdir(path.join(root,'owned'))).length,2)
    await packages.reset('macos-arm64')
    assert.deepEqual(await fs.readdir(path.join(root,'owned')),['.dam-native-runtime-store'])
    assert.equal(database.prepare('SELECT count(*) FROM managed_gguf_packages').pluck().get(),0)
  } finally {
    database.close()
    await fs.rm(root,{recursive:true,force:true})
  }
})
