import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createPublicModelFetch } from '../src/main/model-library-workspace/electron-public-model-network'
import { transferModelFile } from '../src/main/model-library-workspace/model-file-transfer'

await test('a false resumed range publishes nothing, and an honest answer completes the partial file', async () => {
  const signal = new AbortController().signal
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'dam-range-test-'))
  try {
    const content = Buffer.from('public-file-content')
    const file = { name: 'model.gguf', bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }
    const part = path.join(stage, file.name + '.part'), offsets: number[] = []
    await fs.writeFile(part, content.subarray(0, 5))
    const transfer = (range: string) => transferModelFile({ file, stage, signal, progress() {}, open: async offset => {
      offsets.push(offset)
      return new Response(content.subarray(5), { status: 206, headers: { 'content-range': range } })
    } })
    await assert.rejects(transfer(`bytes 0-${file.bytes - 1}/${file.bytes}`), /RANGE_REJECTED/)
    await assert.rejects(fs.stat(path.join(stage, file.name)), { code: 'ENOENT' })
    assert.deepEqual(await fs.readFile(part), content.subarray(0, 5), 'the partial file survives a refused answer')
    await transfer(`bytes 5-${file.bytes - 1}/${file.bytes}`)
    assert.deepEqual(offsets, [5, 5])
    assert.deepEqual(await fs.readFile(path.join(stage, file.name)), content)
  } finally { await fs.rm(stage, { recursive: true, force: true }) }
})

await test('Electron only follows approved Chinese storage hosts and sends no session credentials',async()=>{
  for(const allowed of [true,false]){
    let followed=false,aborted=false
    const request=Object.assign(new EventEmitter(),{setHeader(){},abort(){aborted=true},followRedirect(){followed=true},end(){
      queueMicrotask(()=>{
        request.emit('redirect',307,'GET',allowed?'https://cdn-lfs-cn-1.modelscope.cn/object':'https://huggingface.co/model')
        if(!followed)return
        const incoming=Object.assign(new EventEmitter(),{headers:{'content-type':'application/json'},statusCode:200})
        request.emit('response',incoming);incoming.emit('data',Buffer.from('{"public":true}'));incoming.emit('end')
      })
    }})
    const fetch=createPublicModelFetch(options=>{
      assert.equal(options.credentials,'omit');assert.equal(options.useSessionCookies,false);assert.equal(options.redirect,'manual')
      return request as unknown as Electron.ClientRequest
    })
    const work=fetch('https://modelscope.cn/api/v1/models/Qwen/model/repo',{credentials:'omit',redirect:'manual',signal:new AbortController().signal})
    if(allowed){assert.deepEqual(await(await work).json(),{public:true});assert.equal(aborted,false)}
    else{await assert.rejects(work,/REDIRECT_REJECTED/);assert.equal(aborted,true);assert.equal(followed,false)}
  }
})
